import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { SERVICE_STAGE_LABELS } from '../data/catalogDefaults';
import { BillableStatus, CompanyItem, HandoverRecord, MechanicItem } from '../types/handover';
import {
  buildUnifiedSummaryText,
  extractOsNumbersFromHandover,
  formatMinutesToDecimalHours,
  formatMinutesToHHMM,
  getTeamOvertimeArray,
  getTotalOvertimeMinutesFromRecord,
} from './handoverLogic';

export type ReportModelType =
  | 'MENSAL_COBRANCA_UNIFICADO'
  | 'PASSAGEM_OPERACIONAL'
  | 'PRODUTIVIDADE_MECANICO'
  | 'FATURAMENTO_EMPRESA'
  | 'MENSAL_MECANICO_DIARIO';

export type UnifiedBillingExportVariant = 'COMPLETO_PCP' | 'CLIENTE';

export interface UnifiedBillingMechanicColumn {
  key: string;
  name: string;
  codImp: string;
  totalMinutes: number;
}

export interface UnifiedBillingRow {
  handoverId: string;
  record: HandoverRecord;
  dataIso: string;
  dataFormatted: string;
  base: string;
  empresa: string;
  osNumbers: string;
  matricula: string;
  arrInfo: string;
  depInfo: string;
  tipoCheck: string;
  mechanics: string[];
  quantMec: number;
  inicio: string;
  termino: string;
  durationMinutes: number;
  overtimeScheduleMinutes: number;
  overtimeMaintenanceMinutes: number;
  heGeralMinutes: number;
  additionalServices: string;
  resumo: string;
  billable: BillableStatus;
  osReceived: boolean;
  maskReceived: boolean;
  pcpObs: string;
  perMechanicMinutes: Record<string, number>;
}

export interface UnifiedBillingReportData {
  rows: UnifiedBillingRow[];
  mechanicColumns: UnifiedBillingMechanicColumn[];
  totals: {
    count: number;
    billableCount: number;
    durationMinutes: number;
    overtimeScheduleMinutes: number;
    overtimeMaintenanceMinutes: number;
    heGeralMinutes: number;
  };
}

export interface MechanicSummaryRow {
  codImp: string;
  name: string;
  handoversCount: number;
  regularMinutes: number;
  overtimeMinutes: number;
  totalMinutes: number;
  companies: string[];
}

export interface MechanicDailyPassagemRow {
  handoverId: string;
  data: string;
  codImp: string;
  mechanicName: string;
  base: string;
  empresa: string;
  matricula: string;
  voo: string;
  tipoCheck: string;
  releaseNum: string;
  entradaReal: string;
  saidaReal: string;
  regularMinutes: number;
  overtimeMinutes: number;
  totalMinutes: number;
  approvalStatus: string;
}

export interface MechanicDailySubtotal {
  data: string;
  passagensCount: number;
  regularMinutes: number;
  overtimeMinutes: number;
  totalMinutes: number;
}

export interface CompanyBillingRow {
  empresa: string;
  code: string;
  handoversCount: number;
  serviceDurationMinutes: number;
  manHoursMinutes: number;
  overtimeMinutes: number;
}

function getMechanicKey(codImp: string, name: string): string {
  return `${(codImp || '-').trim().toUpperCase()}::${name.trim().toUpperCase()}`;
}

export function buildUnifiedMonthlyBillingData(
  records: HandoverRecord[],
  mechanicsCatalog: MechanicItem[],
  options?: {
    monthFilter?: string;
    baseFilter?: string;
    variant?: UnifiedBillingExportVariant;
  }
): UnifiedBillingReportData {
  const monthFilter = options?.monthFilter || '';
  const baseFilter = options?.baseFilter || 'TODAS';
  const variant = options?.variant || 'COMPLETO_PCP';

  const filtered = records
    .filter((r) => {
      if (monthFilter && !r.data.startsWith(monthFilter)) return false;
      if (variant === 'CLIENTE' && r.billable === 'NAO') return false;
      return true;
    })
    .sort((a, b) => {
      const byDate = a.data.localeCompare(b.data);
      if (byDate !== 0) return byDate;
      const byStart = a.entradaReal.localeCompare(b.entradaReal);
      if (byStart !== 0) return byStart;
      return a.matricula.localeCompare(b.matricula);
    });

  const mechMap = new Map<string, UnifiedBillingMechanicColumn>();

  for (const m of mechanicsCatalog) {
    if (!m.active) continue;
    const mBase = (m.base || '').trim().toUpperCase();
    if (baseFilter !== 'TODAS' && mBase && mBase !== 'TODAS' && mBase !== baseFilter.toUpperCase()) {
      continue;
    }
    const key = getMechanicKey(m.codImp, m.name);
    if (!mechMap.has(key)) {
      mechMap.set(key, {
        key,
        name: m.name,
        codImp: m.codImp || '-',
        totalMinutes: 0,
      });
    }
  }

  const rows: UnifiedBillingRow[] = filtered.map((r) => {
    const teamCount = Math.max(1, r.teamNames.filter((n) => n.trim().length > 0).length);
    const mechArray = Array.from({ length: 7 }, (_, i) => r.teamNames[i]?.trim() || 'N/A');
    const teamOtArr = getTeamOvertimeArray(teamCount, r.teamOvertimeMinutes, r.overtimeMinutes);
    const perMechanicMinutes: Record<string, number> = {};

    r.teamNames.forEach((rawName, idx) => {
      const name = rawName.trim();
      if (!name) return;
      const code = (r.teamCodes[idx] || '-').trim();
      const key = getMechanicKey(code, name);
      const mins = Math.max(0, Number(teamOtArr[idx]) || 0);
      perMechanicMinutes[key] = (perMechanicMinutes[key] || 0) + mins;

      const col = mechMap.get(key) || {
        key,
        name,
        codImp: code || '-',
        totalMinutes: 0,
      };
      col.totalMinutes += mins;
      mechMap.set(key, col);
    });

    const heGeralMinutes = getTotalOvertimeMinutesFromRecord(r);
    const dataFormatted = r.data.includes('-')
      ? r.data.split('-').reverse().join('/')
      : r.data;

    return {
      handoverId: r.id,
      record: r,
      dataIso: r.data,
      dataFormatted,
      base: r.base,
      empresa: r.empresa,
      osNumbers: extractOsNumbersFromHandover(r),
      matricula: r.matricula,
      arrInfo: r.arrInfo?.trim() || r.voo?.trim() || '-',
      depInfo: r.depInfo?.trim() || r.decolagem?.trim() || r.voo?.trim() || '-',
      tipoCheck: r.tipoCheck || '-',
      mechanics: mechArray,
      quantMec: teamCount,
      inicio: r.entradaReal,
      termino: r.saidaReal,
      durationMinutes: r.durationMinutes,
      overtimeScheduleMinutes: Math.max(0, Number(r.overtimeScheduleMinutes) || 0),
      overtimeMaintenanceMinutes: Math.max(0, Number(r.overtimeMaintenanceMinutes) || 0),
      heGeralMinutes,
      additionalServices: r.additionalServices?.trim() || 'N/A',
      resumo: buildUnifiedSummaryText(r),
      billable: r.billable || 'SIM',
      osReceived: Boolean(r.osReceived),
      maskReceived: Boolean(r.maskReceived),
      pcpObs: r.pcpObs?.trim() || '',
      perMechanicMinutes,
    };
  });

  const mechanicColumns = Array.from(mechMap.values()).sort((a, b) =>
    a.name.localeCompare(b.name)
  );

  const totals = {
    count: rows.length,
    billableCount: rows.filter((r) => r.billable !== 'NAO').length,
    durationMinutes: rows.reduce((acc, r) => acc + r.durationMinutes, 0),
    overtimeScheduleMinutes: rows.reduce((acc, r) => acc + r.overtimeScheduleMinutes, 0),
    overtimeMaintenanceMinutes: rows.reduce((acc, r) => acc + r.overtimeMaintenanceMinutes, 0),
    heGeralMinutes: rows.reduce((acc, r) => acc + r.heGeralMinutes, 0),
  };

  return { rows, mechanicColumns, totals };
}

export function exportUnifiedBillingToExcel(
  records: HandoverRecord[],
  mechanicsCatalog: MechanicItem[],
  options: {
    monthFilter: string;
    baseFilter: string;
    companyFilter: string;
    periodLabel: string;
  },
  variant: UnifiedBillingExportVariant
): void {
  const report = buildUnifiedMonthlyBillingData(records, mechanicsCatalog, {
    monthFilter: options.monthFilter,
    baseFilter: options.baseFilter,
    variant,
  });

  const wb = XLSX.utils.book_new();
  const baseLabel = options.baseFilter === 'TODAS' ? 'TODAS BASES' : options.baseFilter;
  const companyLabel =
    options.companyFilter === 'TODAS' ? 'TODOS OPERADORES' : options.companyFilter.toUpperCase();
  const monthLabel = options.monthFilter || options.periodLabel || 'GERAL';

  const baseHeaders = [
    'DATA',
    'BASE',
    'EMPRESA',
    "Nº O'S",
    'MATRÍCULA',
    'ARR TIME',
    'DEP TIME',
    'ATENDIMENTOS',
    'MEC 1',
    'MEC 2',
    'MEC 3',
    'MEC 4',
    'MEC 5',
    'MEC 6',
    'MEC 7',
    'QUANT MEC',
    'INÍCIO',
    'TÉRMINO',
    'DURAÇÃO',
    'HE ATRASO / GT',
    'HE MANUT.',
    'HE GERAL',
    'SERVIÇOS ADICIONAIS',
    'RESUMO',
  ];

  const pcpHeaders =
    variant === 'COMPLETO_PCP'
      ? ['COBRAR?', "O'S RECEBIDA", 'MÁSCARA', 'OBS PCP']
      : [];
  const mechHeaders =
    variant === 'COMPLETO_PCP'
      ? report.mechanicColumns.map((m) => `${m.name} (${m.codImp})`)
      : [];

  const allHeaders = [...baseHeaders, ...pcpHeaders, ...mechHeaders];

  const titleRow = new Array(allHeaders.length).fill('');
  titleRow[0] = `RELATÓRIO PARA COBRANÇA - ${baseLabel} "${companyLabel}" (${
    variant === 'COMPLETO_PCP' ? 'INTERNO / PCP' : 'CLIENTE'
  })`;

  const topTotalsRow = new Array(allHeaders.length).fill('');
  topTotalsRow[0] = `MÊS: ${monthLabel}`;
  topTotalsRow[4] = `ATEND.: ${report.totals.count}`;
  topTotalsRow[17] = 'TOTAIS';
  topTotalsRow[18] = formatMinutesToHHMM(report.totals.durationMinutes);
  topTotalsRow[19] = formatMinutesToHHMM(report.totals.overtimeScheduleMinutes);
  topTotalsRow[20] = formatMinutesToHHMM(report.totals.overtimeMaintenanceMinutes);
  topTotalsRow[21] = formatMinutesToHHMM(report.totals.heGeralMinutes);

  if (variant === 'COMPLETO_PCP') {
    const mechStartIdx = baseHeaders.length + pcpHeaders.length;
    report.mechanicColumns.forEach((m, i) => {
      topTotalsRow[mechStartIdx + i] = formatMinutesToHHMM(m.totalMinutes);
    });
  }

  const dataRows = report.rows.map((row) => {
    const commonCols = [
      row.dataFormatted,
      row.base,
      row.empresa,
      row.osNumbers,
      row.matricula,
      row.arrInfo,
      row.depInfo,
      row.tipoCheck,
      row.mechanics[0],
      row.mechanics[1],
      row.mechanics[2],
      row.mechanics[3],
      row.mechanics[4],
      row.mechanics[5],
      row.mechanics[6],
      row.quantMec,
      row.inicio,
      row.termino,
      formatMinutesToHHMM(row.durationMinutes),
      formatMinutesToHHMM(row.overtimeScheduleMinutes),
      formatMinutesToHHMM(row.overtimeMaintenanceMinutes),
      formatMinutesToHHMM(row.heGeralMinutes),
      row.additionalServices,
      row.resumo,
    ];

    const pcpCols =
      variant === 'COMPLETO_PCP'
        ? [
            row.billable === 'NAO' ? 'NÃO' : row.billable,
            row.osReceived ? 'SIM' : 'NÃO',
            row.maskReceived ? 'SIM' : 'NÃO',
            row.pcpObs || '-',
          ]
        : [];

    const mechCols =
      variant === 'COMPLETO_PCP'
        ? report.mechanicColumns.map((m) =>
            formatMinutesToHHMM(row.perMechanicMinutes[m.key] || 0)
          )
        : [];

    return [...commonCols, ...pcpCols, ...mechCols];
  });

  const bottomTotalsRow = new Array(allHeaders.length).fill('');
  bottomTotalsRow[0] = 'TOTAL GERAL';
  bottomTotalsRow[4] = `${report.totals.count} atendimento(s)`;
  bottomTotalsRow[18] = formatMinutesToHHMM(report.totals.durationMinutes);
  bottomTotalsRow[19] = formatMinutesToHHMM(report.totals.overtimeScheduleMinutes);
  bottomTotalsRow[20] = formatMinutesToHHMM(report.totals.overtimeMaintenanceMinutes);
  bottomTotalsRow[21] = formatMinutesToHHMM(report.totals.heGeralMinutes);
  if (variant === 'COMPLETO_PCP') {
    const mechStartIdx = baseHeaders.length + pcpHeaders.length;
    report.mechanicColumns.forEach((m, i) => {
      bottomTotalsRow[mechStartIdx + i] = formatMinutesToHHMM(m.totalMinutes);
    });
  }

  const sheetData = [titleRow, topTotalsRow, allHeaders, ...dataRows, bottomTotalsRow];
  const ws = XLSX.utils.aoa_to_sheet(sheetData);

  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: Math.min(allHeaders.length - 1, 15) } },
  ];
  ws['!cols'] = allHeaders.map((h, idx) => {
    if (h === 'RESUMO' || h === 'OBS PCP') return { wch: 46 };
    if (h === 'SERVIÇOS ADICIONAIS') return { wch: 26 };
    if (h.startsWith('MEC ')) return { wch: 18 };
    if (idx === 2) return { wch: 22 };
    if (idx >= baseHeaders.length + pcpHeaders.length) return { wch: 20 };
    return { wch: 14 };
  });

  XLSX.utils.book_append_sheet(wb, ws, 'Relatório Mensal Cobrança');

  // Sheet 2: Resumo por Empresa & Tipo de Atendimento
  const summaryMap = new Map<
    string,
    { empresa: string; tipoCheck: string; count: number; durMin: number; heMin: number }
  >();
  for (const row of report.rows) {
    const key = `${row.empresa}::${row.tipoCheck}`;
    const existing = summaryMap.get(key) || {
      empresa: row.empresa,
      tipoCheck: row.tipoCheck,
      count: 0,
      durMin: 0,
      heMin: 0,
    };
    existing.count += 1;
    existing.durMin += row.durationMinutes;
    existing.heMin += row.heGeralMinutes;
    summaryMap.set(key, existing);
  }
  const summarySheetRows = Array.from(summaryMap.values()).map((s) => ({
    Empresa: s.empresa,
    Tipo_Atendimento: s.tipoCheck,
    Quantidade: s.count,
    Duracao_Total_HHMM: formatMinutesToHHMM(s.durMin),
    HE_Geral_HHMM: formatMinutesToHHMM(s.heMin),
    HE_Geral_Decimal: Number(formatMinutesToDecimalHours(s.heMin)),
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(summarySheetRows),
    'Resumo Atendimentos'
  );

  // Sheet 3 (Internal PCP only): HE Individual por Mecânico
  if (variant === 'COMPLETO_PCP') {
    const mechSummaryRows = report.mechanicColumns.map((m) => ({
      Cod_IMP: m.codImp,
      Mecanico: m.name,
      HE_Total_HHMM: formatMinutesToHHMM(m.totalMinutes),
      HE_Total_Decimal: Number(formatMinutesToDecimalHours(m.totalMinutes)),
    }));
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(mechSummaryRows),
      'HE por Mecânico'
    );
  }

  const slug = `${baseLabel}_${companyLabel}_${monthLabel}_${
    variant === 'CLIENTE' ? 'CLIENTE' : 'COMPLETO_PCP'
  }`.replace(/[^a-zA-Z0-9_-]/g, '_');
  XLSX.writeFile(wb, `RELATORIO_COBRANCA_${slug}.xlsx`);
}

export function buildMechanicSummaries(records: HandoverRecord[]): MechanicSummaryRow[] {
  const map = new Map<string, MechanicSummaryRow>();
  for (const r of records) {
    const teamOt = getTeamOvertimeArray(
      Math.max(1, r.teamNames.length),
      r.teamOvertimeMinutes,
      r.overtimeMinutes
    );
    r.teamCodes.forEach((code, idx) => {
      const name = r.teamNames[idx] || `Mecânico ${code}`;
      const key = `${code}::${name}`;
      const mechOt = teamOt[idx] || 0;
      const existing = map.get(key) || {
        codImp: code,
        name,
        handoversCount: 0,
        regularMinutes: 0,
        overtimeMinutes: 0,
        totalMinutes: 0,
        companies: [],
      };
      existing.handoversCount += 1;
      existing.regularMinutes += r.durationMinutes;
      existing.overtimeMinutes += mechOt;
      existing.totalMinutes += r.durationMinutes + mechOt;
      if (r.empresa && !existing.companies.includes(r.empresa)) {
        existing.companies.push(r.empresa);
      }
      map.set(key, existing);
    });
  }
  return Array.from(map.values()).sort((a, b) => b.totalMinutes - a.totalMinutes);
}

export function buildMechanicDailyRows(
  records: HandoverRecord[],
  monthFilter: string,
  mechanicFilterKey: string
): MechanicDailyPassagemRow[] {
  const rows: MechanicDailyPassagemRow[] = [];

  for (const r of records) {
    if (monthFilter && !r.data.startsWith(monthFilter)) continue;

    const teamOt = getTeamOvertimeArray(
      Math.max(1, r.teamNames.length),
      r.teamOvertimeMinutes,
      r.overtimeMinutes
    );

    r.teamCodes.forEach((code, idx) => {
      const name = r.teamNames[idx] || `Mecânico ${code}`;
      const key = `${code}::${name}`;
      if (mechanicFilterKey !== 'TODOS' && key !== mechanicFilterKey) return;
      const mechOt = teamOt[idx] || 0;

      rows.push({
        handoverId: r.id,
        data: r.data,
        codImp: code,
        mechanicName: name,
        base: r.base,
        empresa: r.empresa,
        matricula: r.matricula,
        voo: r.voo,
        tipoCheck: r.tipoCheck,
        releaseNum: r.releaseNum,
        entradaReal: r.entradaReal,
        saidaReal: r.saidaReal,
        regularMinutes: r.durationMinutes,
        overtimeMinutes: mechOt,
        totalMinutes: r.durationMinutes + mechOt,
        approvalStatus: r.approvalStatus,
      });
    });
  }

  return rows.sort((a, b) => {
    const dateCmp = a.data.localeCompare(b.data);
    if (dateCmp !== 0) return dateCmp;
    const timeCmp = a.entradaReal.localeCompare(b.entradaReal);
    if (timeCmp !== 0) return timeCmp;
    return a.mechanicName.localeCompare(b.mechanicName);
  });
}

export function buildMechanicDailySubtotals(
  rows: MechanicDailyPassagemRow[]
): MechanicDailySubtotal[] {
  const map = new Map<string, MechanicDailySubtotal>();
  for (const row of rows) {
    const existing = map.get(row.data) || {
      data: row.data,
      passagensCount: 0,
      regularMinutes: 0,
      overtimeMinutes: 0,
      totalMinutes: 0,
    };
    existing.passagensCount += 1;
    existing.regularMinutes += row.regularMinutes;
    existing.overtimeMinutes += row.overtimeMinutes;
    existing.totalMinutes += row.totalMinutes;
    map.set(row.data, existing);
  }
  return Array.from(map.values()).sort((a, b) => a.data.localeCompare(b.data));
}

export function buildCompanyBillingSummaries(
  records: HandoverRecord[],
  companiesCatalog: CompanyItem[]
): CompanyBillingRow[] {
  const codeMap = new Map<string, string>();
  for (const c of companiesCatalog) {
    codeMap.set(c.name.toLowerCase(), c.code);
  }

  const map = new Map<string, CompanyBillingRow>();
  for (const r of records) {
    const key = r.empresa;
    const totalOt = getTotalOvertimeMinutesFromRecord(r);
    const existing = map.get(key) || {
      empresa: key,
      code: codeMap.get(key.toLowerCase()) ?? '-',
      handoversCount: 0,
      serviceDurationMinutes: 0,
      manHoursMinutes: 0,
      overtimeMinutes: 0,
    };
    existing.handoversCount += 1;
    existing.serviceDurationMinutes += r.durationMinutes;
    existing.manHoursMinutes += r.totalManHoursMinutes;
    existing.overtimeMinutes += totalOt;
    map.set(key, existing);
  }
  return Array.from(map.values()).sort((a, b) => b.manHoursMinutes - a.manHoursMinutes);
}

export function exportHandoversToExcel(
  records: HandoverRecord[],
  companiesCatalog: CompanyItem[],
  periodLabel: string,
  monthlyOptions?: { monthFilter: string; mechanicFilterKey: string }
): void {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Passagens de Serviço
  const handoversRows = records.map((r) => ({
    Data: r.data,
    Base: r.base,
    Empresa: r.empresa,
    OS_WO: extractOsNumbersFromHandover(r),
    Matricula: r.matricula,
    Voo: r.voo,
    Tipo_AC: r.tipoAc,
    Check: r.tipoCheck,
    Entrada: r.entradaReal,
    Saida: r.saidaReal,
    Duracao_HHMM: formatMinutesToHHMM(r.durationMinutes),
    HE_Geral_HHMM: formatMinutesToHHMM(getTotalOvertimeMinutesFromRecord(r)),
    Homem_Hora_HH: Number(formatMinutesToDecimalHours(r.totalManHoursMinutes)),
    Servicos_Adicionais: r.additionalServices || '-',
    Release: r.releaseNum,
    Situacao: SERVICE_STAGE_LABELS[r.serviceStage],
    Onde_Parou: r.whereStopped,
    Pendencias: r.pendenciasProximoTurno,
    Resp_Continuacao: r.nextResponsibleName,
    Equipe: r.teamNames.map((n, i) => `${n} (${r.teamCodes[i] || '-'})`).join('; '),
    Cobrar: r.billable || 'SIM',
    Status_Auditoria: r.approvalStatus,
    Aprovado_Por: r.approvedByName || '-',
    Alertas: r.auditFlagsCount,
  }));
  const ws1 = XLSX.utils.json_to_sheet(handoversRows);
  XLSX.utils.book_append_sheet(wb, ws1, 'Passagens de Serviço');

  // Sheet 2: Produtividade por Mecânico
  const mechRows = buildMechanicSummaries(records).map((m) => ({
    Cod_IMP: m.codImp,
    Mecanico: m.name,
    Atendimentos: m.handoversCount,
    Horas_Normais_HHMM: formatMinutesToHHMM(m.regularMinutes),
    Horas_Normais_Dec: Number(formatMinutesToDecimalHours(m.regularMinutes)),
    Hora_Extra_HHMM: formatMinutesToHHMM(m.overtimeMinutes),
    Total_Horas_Dec: Number(formatMinutesToDecimalHours(m.totalMinutes)),
    Empresas_Atendidas: m.companies.join(', '),
  }));
  const ws2 = XLSX.utils.json_to_sheet(mechRows);
  XLSX.utils.book_append_sheet(wb, ws2, 'Horas por Mecânico');

  // Sheet 3: Mensal por Mecânico (Dia a Dia / Passagem a Passagem)
  const dailyRows = buildMechanicDailyRows(
    records,
    monthlyOptions?.monthFilter || '',
    monthlyOptions?.mechanicFilterKey || 'TODOS'
  );
  const totalDailyReg = dailyRows.reduce((acc, r) => acc + r.regularMinutes, 0);
  const totalDailyOt = dailyRows.reduce((acc, r) => acc + r.overtimeMinutes, 0);
  const totalDailyAll = dailyRows.reduce((acc, r) => acc + r.totalMinutes, 0);

  const dailySheetRows = dailyRows.map((d) => ({
    Data: d.data,
    Cod_IMP: d.codImp,
    Mecanico: d.mechanicName,
    Base: d.base,
    Empresa: d.empresa,
    Matricula: d.matricula,
    Voo: d.voo || '-',
    Release: d.releaseNum || '-',
    Horario: `${d.entradaReal}-${d.saidaReal}`,
    Horas_Normais_HHMM: formatMinutesToHHMM(d.regularMinutes),
    Hora_Extra_HHMM: formatMinutesToHHMM(d.overtimeMinutes),
    Total_Passagem_HHMM: formatMinutesToHHMM(d.totalMinutes),
    Total_Passagem_Dec: Number(formatMinutesToDecimalHours(d.totalMinutes)),
    Auditoria: d.approvalStatus,
  }));
  dailySheetRows.push({
    Data: 'SOMATÓRIA',
    Cod_IMP: '',
    Mecanico: `${dailyRows.length} passagens`,
    Base: '',
    Empresa: '',
    Matricula: '',
    Voo: '',
    Release: '',
    Horario: '',
    Horas_Normais_HHMM: formatMinutesToHHMM(totalDailyReg),
    Hora_Extra_HHMM: formatMinutesToHHMM(totalDailyOt),
    Total_Passagem_HHMM: formatMinutesToHHMM(totalDailyAll),
    Total_Passagem_Dec: Number(formatMinutesToDecimalHours(totalDailyAll)),
    Auditoria: '',
  });
  const ws3 = XLSX.utils.json_to_sheet(dailySheetRows);
  XLSX.utils.book_append_sheet(wb, ws3, 'Mensal Mecânico Dia a Dia');

  // Sheet 4: Homem-Hora por Empresa
  const compRows = buildCompanyBillingSummaries(records, companiesCatalog).map((c) => ({
    Empresa: c.empresa,
    Codigo: c.code,
    Atendimentos: c.handoversCount,
    Horas_Aeronave_Dec: Number(formatMinutesToDecimalHours(c.serviceDurationMinutes)),
    Total_Homem_Hora_Dec: Number(formatMinutesToDecimalHours(c.manHoursMinutes)),
    Hora_Extra_Dec: Number(formatMinutesToDecimalHours(c.overtimeMinutes)),
  }));
  const ws4 = XLSX.utils.json_to_sheet(compRows);
  XLSX.utils.book_append_sheet(wb, ws4, 'Homem-Hora Empresas');

  const safeSlug = periodLabel.replace(/[^a-zA-Z0-9_-]/g, '_');
  XLSX.writeFile(wb, `IMPACTO_MNT_Relatorio_${safeSlug}.xlsx`);
}

export function exportHandoversToPdf(
  model: ReportModelType,
  records: HandoverRecord[],
  companiesCatalog: CompanyItem[],
  periodLabel: string,
  filterSummary: string,
  monthlyOptions?: {
    monthFilter: string;
    mechanicFilterKey: string;
    mechanicLabel: string;
    mechanicsCatalog?: MechanicItem[];
    baseFilter?: string;
  }
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const nowStr = new Date().toLocaleString('pt-BR');

  // Header
  doc.setFillColor(15, 76, 129);
  doc.rect(0, 0, 297, 22, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text('IMPACTO MNT — Sistema de Passagem de Serviço e Faturamento', 14, 10);
  doc.setFontSize(9);

  const modelTitle =
    model === 'MENSAL_COBRANCA_UNIFICADO'
      ? `Relatório Mensal de Cobrança Unificado — Mês ${monthlyOptions?.monthFilter || 'Todos'}`
      : model === 'PASSAGEM_OPERACIONAL'
      ? 'Relatório Operacional de Passagens e Continuidade'
      : model === 'PRODUTIVIDADE_MECANICO'
      ? 'Relatório Consolidado por Mecânico'
      : model === 'MENSAL_MECANICO_DIARIO'
      ? `Extrato Mensal por Mecânico (Dia a Dia) — ${
          monthlyOptions?.mechanicLabel || 'Todos'
        } · Mês ${monthlyOptions?.monthFilter || 'Todos'}`
      : 'Relatório Consolidado de Homem-Hora por Empresa';

  doc.text(`${modelTitle}  |  Período: ${periodLabel}  |  Emitido: ${nowStr}`, 14, 17);

  doc.setTextColor(30, 41, 59);
  doc.setFontSize(8.5);
  doc.text(`Filtro aplicado: ${filterSummary} (${records.length} registros)`, 14, 28);

  if (model === 'MENSAL_COBRANCA_UNIFICADO') {
    const unified = buildUnifiedMonthlyBillingData(
      records,
      monthlyOptions?.mechanicsCatalog || [],
      {
        monthFilter: monthlyOptions?.monthFilter || '',
        baseFilter: monthlyOptions?.baseFilter || 'TODAS',
        variant: 'CLIENTE',
      }
    );
    autoTable(doc, {
      startY: 32,
      styles: { fontSize: 7, cellPadding: 1.6 },
      headStyles: { fillColor: [15, 76, 129] },
      footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
      head: [[
        'Data',
        'Base / Cia',
        "Nº O'S",
        'Matrícula',
        'ARR / DEP',
        'Atend.',
        'Equipe (Qtd)',
        'Horário',
        'Dur.',
        'HE Geral',
        'Adicionais',
        'Resumo',
      ]],
      body: unified.rows.map((row) => [
        row.dataFormatted,
        `${row.base} / ${row.empresa}`,
        row.osNumbers,
        row.matricula,
        `${row.arrInfo} / ${row.depInfo}`,
        row.tipoCheck,
        `${row.mechanics.filter((m) => m !== 'N/A').slice(0, 3).join(', ')}${
          row.quantMec > 3 ? ` +${row.quantMec - 3}` : ''
        } (${row.quantMec})`,
        `${row.inicio}-${row.termino}`,
        formatMinutesToHHMM(row.durationMinutes),
        formatMinutesToHHMM(row.heGeralMinutes),
        row.additionalServices,
        row.resumo.slice(0, 140),
      ]),
      foot: [[
        'TOTAIS',
        `${unified.totals.count} atend.`,
        '',
        '',
        '',
        '',
        '',
        '',
        formatMinutesToHHMM(unified.totals.durationMinutes),
        formatMinutesToHHMM(unified.totals.heGeralMinutes),
        '',
        '',
      ]],
    });
  } else if (model === 'PASSAGEM_OPERACIONAL') {
    autoTable(doc, {
      startY: 32,
      styles: { fontSize: 7.5, cellPadding: 2 },
      headStyles: { fillColor: [15, 76, 129] },
      head: [[
        'Data', 'Base', 'Empresa', 'Matrícula', 'Voo', 'Check',
        'Horário', 'Situação', 'Onde Parou / Pendências', 'Cont. Responsável', 'Auditoria',
      ]],
      body: records.map((r) => [
        r.data,
        r.base,
        r.empresa,
        r.matricula,
        r.voo || '-',
        r.tipoCheck || '-',
        `${r.entradaReal}-${r.saidaReal}`,
        SERVICE_STAGE_LABELS[r.serviceStage],
        [r.whereStopped, r.pendenciasProximoTurno].filter(Boolean).join(' / ') || '-',
        r.nextResponsibleName ? `${r.nextResponsibleName} (${r.nextResponsibleCodImp || '-'})` : '-',
        r.approvalStatus,
      ]),
    });
  } else if (model === 'PRODUTIVIDADE_MECANICO') {
    const mechRows = buildMechanicSummaries(records);
    autoTable(doc, {
      startY: 32,
      styles: { fontSize: 8.5, cellPadding: 2.5 },
      headStyles: { fillColor: [15, 76, 129] },
      head: [[
        'Cód. IMP', 'Mecânico', 'Atendimentos', 'Horas Normais', 'Hora Extra',
        'Total (HH:MM)', 'Total Decimal (h)', 'Empresas Atendidas',
      ]],
      body: mechRows.map((m) => [
        m.codImp,
        m.name,
        String(m.handoversCount),
        formatMinutesToHHMM(m.regularMinutes),
        formatMinutesToHHMM(m.overtimeMinutes),
        formatMinutesToHHMM(m.totalMinutes),
        formatMinutesToDecimalHours(m.totalMinutes),
        m.companies.join(', '),
      ]),
    });
  } else if (model === 'MENSAL_MECANICO_DIARIO') {
    const dailyRows = buildMechanicDailyRows(
      records,
      monthlyOptions?.monthFilter || '',
      monthlyOptions?.mechanicFilterKey || 'TODOS'
    );
    const totalReg = dailyRows.reduce((acc, d) => acc + d.regularMinutes, 0);
    const totalOt = dailyRows.reduce((acc, d) => acc + d.overtimeMinutes, 0);
    const totalAll = dailyRows.reduce((acc, d) => acc + d.totalMinutes, 0);

    autoTable(doc, {
      startY: 32,
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [15, 76, 129] },
      footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
      head: [[
        'Data', 'IMP', 'Mecânico', 'Base', 'Empresa', 'Matrícula / Voo',
        'Horário', 'H. Normais', 'H. Extra', 'Total Passagem', 'Decimal (h)',
      ]],
      body: dailyRows.map((d) => [
        d.data,
        d.codImp,
        d.mechanicName,
        d.base,
        d.empresa,
        `${d.matricula}${d.voo ? ` / ${d.voo}` : ''}`,
        `${d.entradaReal}-${d.saidaReal}`,
        formatMinutesToHHMM(d.regularMinutes),
        formatMinutesToHHMM(d.overtimeMinutes),
        formatMinutesToHHMM(d.totalMinutes),
        formatMinutesToDecimalHours(d.totalMinutes),
      ]),
      foot: [[
        'SOMATÓRIA',
        '',
        `${dailyRows.length} passagens`,
        '',
        '',
        '',
        '',
        formatMinutesToHHMM(totalReg),
        formatMinutesToHHMM(totalOt),
        formatMinutesToHHMM(totalAll),
        `${formatMinutesToDecimalHours(totalAll)}h`,
      ]],
    });
  } else {
    const compRows = buildCompanyBillingSummaries(records, companiesCatalog);
    const totalAircraftMin = compRows.reduce((acc, c) => acc + c.serviceDurationMinutes, 0);
    const totalManHoursMin = compRows.reduce((acc, c) => acc + c.manHoursMinutes, 0);
    const totalOvertimeMin = compRows.reduce((acc, c) => acc + c.overtimeMinutes, 0);
    autoTable(doc, {
      startY: 32,
      styles: { fontSize: 8.5, cellPadding: 2.5 },
      headStyles: { fillColor: [15, 76, 129] },
      footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
      head: [[
        'Empresa', 'Cód.', 'Atendimentos', 'Horas Aeronave',
        'Homem-Hora (HH)', 'Hora Extra',
      ]],
      body: compRows.map((c) => [
        c.empresa,
        c.code,
        String(c.handoversCount),
        formatMinutesToDecimalHours(c.serviceDurationMinutes),
        formatMinutesToDecimalHours(c.manHoursMinutes),
        formatMinutesToDecimalHours(c.overtimeMinutes),
      ]),
      foot: [[
        'TOTAL GERAL',
        '',
        String(records.length),
        `${formatMinutesToDecimalHours(totalAircraftMin)}h`,
        `${formatMinutesToDecimalHours(totalManHoursMin)}h`,
        `${formatMinutesToDecimalHours(totalOvertimeMin)}h`,
      ]],
    });
  }

  const safeSlug = `${model}_${periodLabel}`.replace(/[^a-zA-Z0-9_-]/g, '_');
  doc.save(`IMPACTO_MNT_${safeSlug}.pdf`);
}
