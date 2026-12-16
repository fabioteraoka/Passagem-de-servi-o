import ExcelJS from 'exceljs';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { SERVICE_STAGE_LABELS } from '../data/catalogDefaults';
import { BillableStatus, CompanyItem, HandoverRecord, MechanicItem } from '../types/handover';
import {
  CompanyBrandProfile,
  CompanyReportLayoutKey,
  formatMonthUpperPt,
  getCompanyLogoPngDataUrl,
  getImpactoLogoPngDataUrl,
  hexToArgb,
  IMPACTO_BRAND,
  resolveCompanyBrandProfile,
} from './companyBranding';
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
export type ReportLayoutPreference = 'AUTO_EMPRESA' | 'UNIFICADO';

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
    if (
      baseFilter !== 'TODAS' &&
      mBase &&
      mBase !== 'TODAS' &&
      mBase !== baseFilter.toUpperCase()
    ) {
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
      arrInfo: r.arrInfo?.trim() || r.voo?.trim() || 'PNT',
      depInfo: r.depInfo?.trim() || r.decolagem?.trim() || r.voo?.trim() || 'PNT',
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

function resolveEffectiveCompanyForReport(
  companyFilter: string,
  records: HandoverRecord[],
  companiesCatalog: CompanyItem[]
): CompanyBrandProfile {
  let targetName = companyFilter;
  if (!targetName || targetName === 'TODAS') {
    const distinctCompanies = Array.from(new Set(records.map((r) => r.empresa).filter(Boolean)));
    if (distinctCompanies.length === 1) {
      targetName = distinctCompanies[0];
    }
  }
  const catalogMatch = companiesCatalog.find(
    (c) => c.name.toLowerCase() === (targetName || '').toLowerCase()
  );
  return resolveCompanyBrandProfile(targetName || 'TODAS', catalogMatch?.code);
}

interface CompanyTableSpec {
  layoutKey: CompanyReportLayoutKey;
  groupHeaders?: Array<{ label: string; colStart: number; colEnd: number }>;
  headers: string[];
  colWidths: number[];
  centerCols: Set<number>;
  wrapCols: Set<number>;
  pcpColsStart?: number;
  rows: (string | number)[][];
  totalsRow: (string | number)[];
  topKpiSummary: Array<{ label: string; value: string }>;
}

function buildCompanySpecificTableSpec(
  layoutKey: CompanyReportLayoutKey,
  report: UnifiedBillingReportData,
  variant: UnifiedBillingExportVariant
): CompanyTableSpec {
  const isPcp = variant === 'COMPLETO_PCP';

  if (layoutKey === 'EUROATLANTIC') {
    const baseHeaders = [
      'DATA',
      "Nº O'S",
      'AERONAVE',
      'ARR TIME',
      'DEP TIME',
      'CHECK:',
      'MECANICO 1',
      'MECANICO 2',
      'MECANICO 3',
      'MECANICO 4',
      'MECANICO 5',
      'MECANICO 6',
      'MECANICO 7',
      'HE GERAL',
      'Quant Mec',
      'Cobrar atendimento',
      'INICIO',
      'TÉRMINO',
      'RESUMO',
    ];
    const pcpHeaders = isPcp
      ? ['O´S RECEBIDA:', 'MASCARA DO ATENDIMENTO:', 'OBS:']
      : [];
    const mechHeaders = isPcp
      ? report.mechanicColumns.map((m) => `${m.name.split(' ')[0].toUpperCase()} (${m.codImp})`)
      : [];
    const headers = [...baseHeaders, ...pcpHeaders, ...mechHeaders];
    const pcpColsStart = isPcp ? baseHeaders.length : undefined;

    const rows = report.rows.map((r) => {
      const obsPlus = [
        r.additionalServices !== 'N/A' ? `Adic: ${r.additionalServices}` : '',
        r.pcpObs,
      ]
        .filter(Boolean)
        .join(' · ');
      const base = [
        r.dataFormatted,
        r.osNumbers,
        r.matricula,
        r.arrInfo,
        r.depInfo,
        r.tipoCheck,
        ...r.mechanics,
        formatMinutesToHHMM(r.heGeralMinutes),
        r.quantMec,
        r.billable === 'NAO' ? 'NÃO' : r.billable,
        r.inicio,
        r.termino,
        r.resumo,
      ];
      const pcp = isPcp
        ? [
            r.osReceived ? 'TRUE' : 'FALSE',
            r.maskReceived ? 'TRUE' : 'FALSE',
            obsPlus || '-',
          ]
        : [];
      const mechs = isPcp
        ? report.mechanicColumns.map((m) => formatMinutesToHHMM(r.perMechanicMinutes[m.key] || 0))
        : [];
      return [...base, ...pcp, ...mechs];
    });

    const totalsRow = new Array(headers.length).fill('');
    totalsRow[0] = 'TOTAL GERAL';
    totalsRow[2] = `${report.totals.count} atendimento(s)`;
    totalsRow[13] = formatMinutesToHHMM(report.totals.heGeralMinutes);
    totalsRow[15] = `${report.totals.billableCount} faturáveis`;
    if (isPcp) {
      const mechStart = baseHeaders.length + pcpHeaders.length;
      report.mechanicColumns.forEach((m, idx) => {
        totalsRow[mechStart + idx] = formatMinutesToHHMM(m.totalMinutes);
      });
    }

    return {
      layoutKey,
      headers,
      colWidths: headers.map((h, i) =>
        h === 'RESUMO'
          ? 48
          : h === 'OBS:'
          ? 28
          : i >= 6 && i <= 12
          ? 16
          : i >= baseHeaders.length + pcpHeaders.length
          ? 16
          : 14
      ),
      centerCols: new Set([0, 1, 2, 3, 4, 5, 13, 14, 15, 16, 17, 19, 20]),
      wrapCols: new Set([18, 21]),
      pcpColsStart,
      rows,
      totalsRow,
      topKpiSummary: [
        { label: 'TOTAL DE ITENS', value: String(report.totals.count) },
        { label: 'HE GERAL', value: formatMinutesToHHMM(report.totals.heGeralMinutes) },
        { label: 'FATURÁVEIS', value: String(report.totals.billableCount) },
      ],
    };
  }

  if (layoutKey === 'ATLAS') {
    const baseHeaders = [
      'DATA',
      "Nº O'S",
      'AERONAVE',
      'NUMERO DO VOO CHEGADA',
      'NUMERO DO VOO SAÍDA',
      'SERVIÇO EXECUTADO',
      'MECANICO 1',
      'MECANICO 2',
      'MECANICO 3',
      'TOTAL DE HORAS EXTRAS schedule',
      'SERVIÇOS MANUTENÇÃO',
      'SERVIÇOS ADICIONAIS',
      'OBSERVAÇÃO',
      'INICIO',
      'TÉRMINO',
      'DURAÇÃO',
    ];
    const pcpHeaders = isPcp ? ['COBRAR?', "O'S RECEBIDA", 'MÁSCARA', 'OBS PCP'] : [];
    const headers = [...baseHeaders, ...pcpHeaders];
    const rows = report.rows.map((r) => {
      const base = [
        r.dataFormatted,
        r.osNumbers,
        r.matricula,
        r.arrInfo,
        r.depInfo,
        r.tipoCheck,
        r.mechanics[0],
        r.mechanics[1],
        r.mechanics[2],
        formatMinutesToHHMM(r.overtimeScheduleMinutes),
        formatMinutesToHHMM(r.overtimeMaintenanceMinutes),
        r.additionalServices,
        r.resumo,
        r.inicio,
        r.termino,
        formatMinutesToHHMM(r.durationMinutes),
      ];
      const pcp = isPcp
        ? [
            r.billable === 'NAO' ? 'NÃO' : r.billable,
            r.osReceived ? 'SIM' : 'NÃO',
            r.maskReceived ? 'SIM' : 'NÃO',
            r.pcpObs || '-',
          ]
        : [];
      return [...base, ...pcp];
    });
    const totalsRow = new Array(headers.length).fill('');
    totalsRow[0] = 'TOTAL';
    totalsRow[2] = `${report.totals.count} SVÇ`;
    totalsRow[9] = formatMinutesToHHMM(report.totals.overtimeScheduleMinutes);
    totalsRow[10] = formatMinutesToHHMM(report.totals.overtimeMaintenanceMinutes);
    totalsRow[15] = formatMinutesToHHMM(report.totals.durationMinutes);

    return {
      layoutKey,
      headers,
      colWidths: headers.map((h, i) =>
        h === 'OBSERVAÇÃO' || h === 'OBS PCP'
          ? 44
          : h === 'SERVIÇOS ADICIONAIS'
          ? 24
          : i >= 6 && i <= 8
          ? 17
          : 15
      ),
      centerCols: new Set([0, 1, 2, 3, 4, 5, 9, 10, 13, 14, 15, 16, 17, 18]),
      wrapCols: new Set([11, 12, 19]),
      pcpColsStart: isPcp ? baseHeaders.length : undefined,
      rows,
      totalsRow,
      topKpiSummary: [
        { label: 'TOTAL DE HE', value: formatMinutesToHHMM(report.totals.heGeralMinutes) },
        { label: 'TOTAL DE SVÇ', value: String(report.totals.count) },
        { label: 'DURAÇÃO TOTAL', value: formatMinutesToHHMM(report.totals.durationMinutes) },
      ],
    };
  }

  if (layoutKey === 'KALITTA') {
    const baseHeaders = [
      'DATA',
      "Nº O'S",
      'AERONAVE',
      'SERVIÇO EXECUTADO',
      'MCC 1',
      'MCC 2',
      'HORA EXTRA ATRASO SAIDA',
      'HORA EXTRA Manutenção',
      'SERVIÇOS ADICIONAIS',
      'OBSERVAÇÃO',
      'INICIO',
      'TÉRMINO',
      'RESUMO',
    ];
    const pcpHeaders = isPcp ? ['COBRAR?', "O'S RECEBIDA", 'MÁSCARA', 'OBS PCP'] : [];
    const headers = [...baseHeaders, ...pcpHeaders];
    const rows = report.rows.map((r) => {
      const base = [
        r.dataFormatted,
        r.osNumbers,
        r.matricula,
        r.tipoCheck,
        r.mechanics[0],
        r.mechanics[1],
        formatMinutesToHHMM(r.overtimeScheduleMinutes),
        formatMinutesToHHMM(r.overtimeMaintenanceMinutes),
        r.additionalServices,
        r.record.pendenciasProximoTurno || r.record.whereStopped || 'N/A',
        r.inicio,
        r.termino,
        r.resumo,
      ];
      const pcp = isPcp
        ? [
            r.billable === 'NAO' ? 'NÃO' : r.billable,
            r.osReceived ? 'SIM' : 'NÃO',
            r.maskReceived ? 'SIM' : 'NÃO',
            r.pcpObs || '-',
          ]
        : [];
      return [...base, ...pcp];
    });
    const totalsRow = new Array(headers.length).fill('');
    totalsRow[0] = 'TOTAL';
    totalsRow[2] = `${report.totals.count} SVÇ`;
    totalsRow[6] = formatMinutesToHHMM(report.totals.overtimeScheduleMinutes);
    totalsRow[7] = formatMinutesToHHMM(report.totals.overtimeMaintenanceMinutes);

    return {
      layoutKey,
      headers,
      colWidths: headers.map((h) =>
        h === 'OBSERVAÇÃO' || h === 'RESUMO' || h === 'OBS PCP'
          ? 38
          : h === 'SERVIÇOS ADICIONAIS'
          ? 24
          : 16
      ),
      centerCols: new Set([0, 1, 2, 3, 6, 7, 10, 11, 13, 14, 15]),
      wrapCols: new Set([8, 9, 12, 16]),
      pcpColsStart: isPcp ? baseHeaders.length : undefined,
      rows,
      totalsRow,
      topKpiSummary: [
        { label: 'TOTAL DE HE', value: formatMinutesToHHMM(report.totals.heGeralMinutes) },
        { label: 'TOTAL DE SVÇ', value: String(report.totals.count) },
      ],
    };
  }

  if (layoutKey === 'ORBITAL_WAMOS') {
    const baseHeaders = [
      'DATA',
      "Nº O'S",
      'AERONAVE',
      'CHECK:',
      'TEC 1',
      'TEC 2',
      "TAREFAS NA O'S",
      'ITENS DE MANUTENÇÃO',
      'INICIO',
      'TÉRMINO',
      'OVERTIME',
      'RESUMO',
    ];
    const pcpHeaders = isPcp
      ? ['OS RECEBIDA:', 'MASCARA DO ATENDIMENTO:', 'OBS:']
      : [];
    const headers = [...baseHeaders, ...pcpHeaders];
    const rows = report.rows.map((r) => {
      const base = [
        r.dataFormatted,
        r.osNumbers,
        r.matricula,
        r.tipoCheck,
        r.mechanics[0],
        r.mechanics[1],
        r.record.whereStopped || 'N/A',
        r.additionalServices !== 'N/A' ? r.additionalServices : '0',
        r.inicio,
        r.termino,
        formatMinutesToHHMM(r.heGeralMinutes),
        r.resumo,
      ];
      const pcp = isPcp
        ? [
            r.osReceived ? 'TRUE' : 'FALSE',
            r.maskReceived ? 'TRUE' : 'FALSE',
            r.pcpObs || '-',
          ]
        : [];
      return [...base, ...pcp];
    });
    const totalsRow = new Array(headers.length).fill('');
    totalsRow[0] = 'TOTAL DE ITENS';
    totalsRow[2] = `${report.totals.count}`;
    totalsRow[10] = formatMinutesToHHMM(report.totals.heGeralMinutes);

    return {
      layoutKey,
      headers,
      colWidths: headers.map((h) =>
        h === 'RESUMO' || h === 'OBS:'
          ? 44
          : h === "TAREFAS NA O'S" || h === 'ITENS DE MANUTENÇÃO'
          ? 24
          : 15
      ),
      centerCols: new Set([0, 1, 2, 3, 8, 9, 10, 12, 13]),
      wrapCols: new Set([6, 7, 11, 14]),
      pcpColsStart: isPcp ? baseHeaders.length : undefined,
      rows,
      totalsRow,
      topKpiSummary: [
        { label: 'TOTAL DE ITENS', value: String(report.totals.count) },
        { label: 'OVERTIME', value: formatMinutesToHHMM(report.totals.heGeralMinutes) },
      ],
    };
  }

  if (layoutKey === 'KOREAN_AVION') {
    const baseHeaders = [
      'DATA',
      "Nº O'S",
      'AERONAVE',
      'NUMERO DO VOO ARR',
      'NUMERO DO VOO DEP',
      'SERVIÇO EXECUTADO',
      'MCC 1',
      'MCC 2',
      'MCC 3',
      'MCC 4',
      'HOMEM HORA EXTRA A COBRAR (HH 2)',
      'OBSERVAÇÃO',
      'INICIO',
      'TÉRMINO',
    ];
    const pcpHeaders = isPcp ? ['COBRAR?', "O'S RECEBIDA", 'MÁSCARA', 'OBS PCP'] : [];
    const headers = [...baseHeaders, ...pcpHeaders];
    const rows = report.rows.map((r) => {
      const base = [
        r.dataFormatted,
        r.osNumbers,
        r.matricula,
        r.arrInfo,
        r.depInfo,
        r.tipoCheck,
        r.mechanics[0],
        r.mechanics[1],
        r.mechanics[2],
        r.mechanics[3],
        formatMinutesToHHMM(r.heGeralMinutes),
        r.resumo,
        r.inicio,
        r.termino,
      ];
      const pcp = isPcp
        ? [
            r.billable === 'NAO' ? 'NÃO' : r.billable,
            r.osReceived ? 'SIM' : 'NÃO',
            r.maskReceived ? 'SIM' : 'NÃO',
            r.pcpObs || '-',
          ]
        : [];
      return [...base, ...pcp];
    });
    const totalsRow = new Array(headers.length).fill('');
    totalsRow[0] = 'TOTAL DE HE';
    totalsRow[2] = `${report.totals.count} atend.`;
    totalsRow[10] = formatMinutesToHHMM(report.totals.heGeralMinutes);

    return {
      layoutKey,
      groupHeaders: [{ label: 'MECÂNICO', colStart: 7, colEnd: 10 }],
      headers,
      colWidths: headers.map((h) =>
        h === 'OBSERVAÇÃO' || h === 'OBS PCP' ? 42 : 16
      ),
      centerCols: new Set([0, 1, 2, 3, 4, 5, 10, 12, 13, 14, 15, 16]),
      wrapCols: new Set([11, 17]),
      pcpColsStart: isPcp ? baseHeaders.length : undefined,
      rows,
      totalsRow,
      topKpiSummary: [
        { label: 'TOTAL DE HE', value: formatMinutesToHHMM(report.totals.heGeralMinutes) },
        { label: 'ATENDIMENTOS', value: String(report.totals.count) },
      ],
    };
  }

  // UNIFICADO (Multi-operator or general companies)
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
  const pcpHeaders = isPcp
    ? ['COBRAR?', "O'S RECEBIDA", 'MÁSCARA', 'OBS PCP']
    : [];
  const mechHeaders = isPcp
    ? report.mechanicColumns.map((m) => `${m.name} (${m.codImp})`)
    : [];
  const headers = [...baseHeaders, ...pcpHeaders, ...mechHeaders];

  const rows = report.rows.map((row) => {
    const commonCols = [
      row.dataFormatted,
      row.base,
      row.empresa,
      row.osNumbers,
      row.matricula,
      row.arrInfo,
      row.depInfo,
      row.tipoCheck,
      ...row.mechanics,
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
    const pcpCols = isPcp
      ? [
          row.billable === 'NAO' ? 'NÃO' : row.billable,
          row.osReceived ? 'SIM' : 'NÃO',
          row.maskReceived ? 'SIM' : 'NÃO',
          row.pcpObs || '-',
        ]
      : [];
    const mechCols = isPcp
      ? report.mechanicColumns.map((m) =>
          formatMinutesToHHMM(row.perMechanicMinutes[m.key] || 0)
        )
      : [];
    return [...commonCols, ...pcpCols, ...mechCols];
  });

  const totalsRow = new Array(headers.length).fill('');
  totalsRow[0] = 'TOTAL GERAL';
  totalsRow[4] = `${report.totals.count} atendimento(s)`;
  totalsRow[18] = formatMinutesToHHMM(report.totals.durationMinutes);
  totalsRow[19] = formatMinutesToHHMM(report.totals.overtimeScheduleMinutes);
  totalsRow[20] = formatMinutesToHHMM(report.totals.overtimeMaintenanceMinutes);
  totalsRow[21] = formatMinutesToHHMM(report.totals.heGeralMinutes);
  if (isPcp) {
    const mechStartIdx = baseHeaders.length + pcpHeaders.length;
    report.mechanicColumns.forEach((m, i) => {
      totalsRow[mechStartIdx + i] = formatMinutesToHHMM(m.totalMinutes);
    });
  }

  return {
    layoutKey: 'UNIFICADO',
    headers,
    colWidths: headers.map((h, idx) => {
      if (h === 'RESUMO' || h === 'OBS PCP') return 46;
      if (h === 'SERVIÇOS ADICIONAIS') return 26;
      if (h.startsWith('MEC ')) return 18;
      if (idx === 2) return 22;
      if (idx >= baseHeaders.length + pcpHeaders.length) return 20;
      return 14;
    }),
    centerCols: new Set([0, 1, 3, 4, 5, 6, 7, 15, 16, 17, 18, 19, 20, 21, 24, 25, 26]),
    wrapCols: new Set([22, 23, 27]),
    pcpColsStart: isPcp ? baseHeaders.length : undefined,
    rows,
    totalsRow,
    topKpiSummary: [
      { label: 'TOTAL DE ITENS', value: String(report.totals.count) },
      { label: 'DURAÇÃO', value: formatMinutesToHHMM(report.totals.durationMinutes) },
      { label: 'HE GERAL', value: formatMinutesToHHMM(report.totals.heGeralMinutes) },
    ],
  };
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function applyThinBorder(cell: ExcelJS.Cell, colorArgb = 'FFCBD5E1') {
  cell.border = {
    top: { style: 'thin', color: { argb: colorArgb } },
    left: { style: 'thin', color: { argb: colorArgb } },
    bottom: { style: 'thin', color: { argb: colorArgb } },
    right: { style: 'thin', color: { argb: colorArgb } },
  };
}

function styleSimpleWorkbookSheet(
  ws: ExcelJS.Worksheet,
  profile: CompanyBrandProfile,
  title: string,
  subtitle: string,
  headers: string[],
  rows: (string | number)[][],
  wb: ExcelJS.Workbook,
  impactoPng: string,
  companyPng: string,
  totalsRow?: (string | number)[]
) {
  const colCount = Math.max(6, headers.length);
  ws.views = [{ state: 'frozen', ySplit: 5 }];

  // Rows 1..3: Brand Header Banner with dual logos
  ws.getRow(1).height = 24;
  ws.getRow(2).height = 24;
  ws.getRow(3).height = 20;
  ws.getRow(4).height = 10;

  for (let r = 1; r <= 3; r++) {
    for (let c = 1; c <= colCount; c++) {
      const cell = ws.getCell(r, c);
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: r === 1 ? hexToArgb(profile.primaryHex) : hexToArgb(profile.tintHex) },
      };
    }
  }

  const titleStartCol = Math.min(3, colCount);
  const titleEndCol = Math.max(titleStartCol, colCount - 2);
  if (titleEndCol >= titleStartCol) {
    ws.mergeCells(1, titleStartCol, 1, titleEndCol);
    ws.mergeCells(2, titleStartCol, 2, titleEndCol);
  }

  const titleCell = ws.getCell(1, titleStartCol);
  titleCell.value = title;
  titleCell.font = {
    name: 'Calibri',
    size: 13,
    bold: true,
    color: { argb: 'FFFFFFFF' },
  };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };

  const subCell = ws.getCell(2, titleStartCol);
  subCell.value = subtitle;
  subCell.font = {
    name: 'Calibri',
    size: 10,
    bold: true,
    color: { argb: hexToArgb(profile.secondaryHex) },
  };
  subCell.alignment = { vertical: 'middle', horizontal: 'center' };

  if (impactoPng) {
    const imgId = wb.addImage({ base64: impactoPng, extension: 'png' });
    ws.addImage(imgId, {
      tl: { col: 0.1, row: 0.15 },
      ext: { width: 175, height: 45 },
    });
  }
  if (companyPng && colCount >= 5) {
    const compImgId = wb.addImage({ base64: companyPng, extension: 'png' });
    ws.addImage(compImgId, {
      tl: { col: Math.max(colCount - 1.85, 2.5), row: 0.15 },
      ext: { width: 175, height: 45 },
    });
  }

  const headerRowIdx = 5;
  const headerRow = ws.getRow(headerRowIdx);
  headerRow.height = 28;
  headers.forEach((h, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = h;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: hexToArgb(profile.primaryHex) },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    applyThinBorder(cell, hexToArgb(profile.secondaryHex));
  });

  rows.forEach((rowVals, rIdx) => {
    const excelRow = ws.getRow(headerRowIdx + 1 + rIdx);
    const zebra = rIdx % 2 === 1;
    rowVals.forEach((val, cIdx) => {
      const cell = excelRow.getCell(cIdx + 1);
      cell.value = val;
      cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
      if (zebra) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      }
      cell.alignment = {
        vertical: 'middle',
        horizontal: typeof val === 'number' ? 'right' : 'left',
        wrapText: true,
      };
      applyThinBorder(cell);
    });
  });

  if (totalsRow) {
    const totRow = ws.getRow(headerRowIdx + 1 + rows.length);
    totRow.height = 24;
    totalsRow.forEach((val, cIdx) => {
      const cell = totRow.getCell(cIdx + 1);
      cell.value = val;
      cell.font = {
        name: 'Calibri',
        size: 10,
        bold: true,
        color: { argb: hexToArgb(profile.secondaryHex) },
      };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: hexToArgb(profile.tintHex) },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: typeof val === 'number' ? 'right' : 'center',
      };
      applyThinBorder(cell, hexToArgb(profile.primaryHex));
    });
  }

  headers.forEach((h, i) => {
    const col = ws.getColumn(i + 1);
    col.width = Math.max(15, Math.min(42, h.length + 6));
  });
}

export async function exportUnifiedBillingToExcel(
  records: HandoverRecord[],
  mechanicsCatalog: MechanicItem[],
  options: {
    monthFilter: string;
    baseFilter: string;
    companyFilter: string;
    periodLabel: string;
    companiesCatalog?: CompanyItem[];
    layoutPreference?: ReportLayoutPreference;
  },
  variant: UnifiedBillingExportVariant
): Promise<void> {
  const report = buildUnifiedMonthlyBillingData(records, mechanicsCatalog, {
    monthFilter: options.monthFilter,
    baseFilter: options.baseFilter,
    variant,
  });

  const companiesCatalog = options.companiesCatalog || [];
  const profile = resolveEffectiveCompanyForReport(
    options.companyFilter,
    report.rows.map((r) => r.record),
    companiesCatalog
  );

  const effectiveLayoutKey: CompanyReportLayoutKey =
    options.layoutPreference === 'UNIFICADO' ? 'UNIFICADO' : profile.layoutKey;

  const spec = buildCompanySpecificTableSpec(effectiveLayoutKey, report, variant);

  const [impactoPng, companyPng] = await Promise.all([
    getImpactoLogoPngDataUrl(),
    Promise.resolve(getCompanyLogoPngDataUrl(profile)),
  ]);

  const wb = new ExcelJS.Workbook();
  wb.creator = 'IMPACTO MNT';
  wb.created = new Date();

  const baseLabel = options.baseFilter === 'TODAS' ? 'TODAS BASES' : options.baseFilter;
  const companyLabel =
    options.companyFilter === 'TODAS' ? profile.displayName : options.companyFilter.toUpperCase();
  const monthLabel = formatMonthUpperPt(options.monthFilter, options.periodLabel);
  const reportTitle = profile.buildReportTitle(
    options.baseFilter,
    options.companyFilter === 'TODAS'
  );

  const ws = wb.addWorksheet('Relatório Mensal Cobrança', {
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });

  const colCount = spec.headers.length;
  const hasGroupRow = Boolean(spec.groupHeaders && spec.groupHeaders.length > 0);
  const headerRowIdx = hasGroupRow ? 6 : 5;
  ws.views = [{ state: 'frozen', ySplit: headerRowIdx }];

  // Rows 1..4: Visual Corporate Banner matching client spreadsheet
  ws.getRow(1).height = 8;
  ws.getRow(2).height = 28;
  ws.getRow(3).height = 18;
  ws.getRow(4).height = 24;

  // Accent bar on row 1
  for (let c = 1; c <= colCount; c++) {
    const c1 = ws.getCell(1, c);
    c1.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: hexToArgb(profile.accentHex) },
    };
  }

  // Row 2 & 3 backdrop
  for (let r = 2; r <= 4; r++) {
    for (let c = 1; c <= colCount; c++) {
      const cell = ws.getCell(r, c);
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: {
          argb:
            r === 2
              ? hexToArgb(profile.primaryHex)
              : hexToArgb(profile.tintHex),
        },
      };
    }
  }

  // Center title across middle columns (leaving room for left IMPACTO logo and right Airline logo)
  const titleStart = Math.min(4, Math.max(1, colCount - 4));
  const titleEnd = Math.max(titleStart, colCount - 4);
  if (titleEnd >= titleStart) {
    ws.mergeCells(2, titleStart, 2, titleEnd);
    ws.mergeCells(3, titleStart, 3, titleEnd);
  }

  const titleCell = ws.getCell(2, titleStart);
  titleCell.value = `${reportTitle}  (${variant === 'COMPLETO_PCP' ? 'INTERNO / PCP' : 'CLIENTE'})`;
  titleCell.font = {
    name: 'Calibri',
    size: 14,
    bold: true,
    color: { argb: 'FFFFFFFF' },
  };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };

  const subTitleCell = ws.getCell(3, titleStart);
  subTitleCell.value = `BASE: ${baseLabel}   ·   PERÍODO: ${monthLabel}`;
  subTitleCell.font = {
    name: 'Calibri',
    size: 10,
    bold: true,
    color: { argb: hexToArgb(profile.secondaryHex) },
  };
  subTitleCell.alignment = { vertical: 'middle', horizontal: 'center' };

  // Row 4: Top summary strip matching real spreadsheets (Month on left, KPI totals on right)
  const monthCell = ws.getCell(4, 1);
  monthCell.value = monthLabel;
  monthCell.font = {
    name: 'Calibri',
    size: 11,
    bold: true,
    color: { argb: hexToArgb(profile.primaryHex) },
  };
  monthCell.alignment = { vertical: 'middle', horizontal: 'left' };

  spec.topKpiSummary.forEach((kpi, idx) => {
    const targetCol = Math.max(4, Math.min(colCount - 1, 5 + idx * 3));
    const lblCell = ws.getCell(4, targetCol);
    lblCell.value = `${kpi.label}: ${kpi.value}`;
    lblCell.font = {
      name: 'Calibri',
      size: 10,
      bold: true,
      color: { argb: hexToArgb(profile.secondaryHex) },
    };
    lblCell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFFFFFFF' },
    };
    lblCell.alignment = { vertical: 'middle', horizontal: 'center' };
    applyThinBorder(lblCell, hexToArgb(profile.primaryHex));
  });

  // Embed dual logos: IMPACTO MNT on top-left, Client Airline on top-right
  if (impactoPng) {
    const impId = wb.addImage({ base64: impactoPng, extension: 'png' });
    ws.addImage(impId, {
      tl: { col: 0.15, row: 1.1 },
      ext: { width: 190, height: 48 },
    });
  }
  if (companyPng && colCount >= 7) {
    const compId = wb.addImage({ base64: companyPng, extension: 'png' });
    ws.addImage(compId, {
      tl: { col: Math.max(colCount - 2.6, 3.5), row: 1.1 },
      ext: { width: 190, height: 48 },
    });
  }

  // Optional grouped header row (e.g. Korean Air / Avion "MECÂNICO" spanning MCC 1..4)
  if (hasGroupRow && spec.groupHeaders) {
    const gRow = ws.getRow(5);
    gRow.height = 20;
    for (let c = 1; c <= colCount; c++) {
      const cell = gRow.getCell(c);
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: hexToArgb(profile.tintHex) },
      };
      applyThinBorder(cell, hexToArgb(profile.primaryHex));
    }
    for (const grp of spec.groupHeaders) {
      if (grp.colEnd <= colCount) {
        ws.mergeCells(5, grp.colStart, 5, grp.colEnd);
        const cell = ws.getCell(5, grp.colStart);
        cell.value = grp.label;
        cell.font = {
          name: 'Calibri',
          size: 10,
          bold: true,
          color: { argb: hexToArgb(profile.primaryHex) },
        };
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      }
    }
  }

  // Main column headers
  const hRow = ws.getRow(headerRowIdx);
  hRow.height = 30;
  spec.headers.forEach((h, idx) => {
    const cell = hRow.getCell(idx + 1);
    const isPcpCol = spec.pcpColsStart !== undefined && idx >= spec.pcpColsStart;
    cell.value = h;
    cell.font = {
      name: 'Calibri',
      size: 9.5,
      bold: true,
      color: { argb: 'FFFFFFFF' },
    };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: {
        argb: isPcpCol
          ? hexToArgb(profile.secondaryHex)
          : hexToArgb(profile.primaryHex),
      },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    applyThinBorder(cell, 'FFFFFFFF');
  });

  // Data rows
  spec.rows.forEach((rowVals, rIdx) => {
    const excelRow = ws.getRow(headerRowIdx + 1 + rIdx);
    const isZebra = rIdx % 2 === 1;
    const rawRec = report.rows[rIdx]?.record;
    const isNonBillable = rawRec?.billable === 'NAO';

    let maxLines = 1;
    rowVals.forEach((val, cIdx) => {
      const str = String(val ?? '');
      if (spec.wrapCols.has(cIdx)) {
        const lines = str.split('\n').reduce((acc, ln) => acc + Math.max(1, Math.ceil(ln.length / 42)), 0);
        if (lines > maxLines) maxLines = Math.min(8, lines);
      }

      const cell = excelRow.getCell(cIdx + 1);
      cell.value = val;
      cell.font = {
        name: 'Calibri',
        size: 9.5,
        color: { argb: isNonBillable ? 'FF64748B' : 'FF0F172A' },
      };

      const isPcpCol = spec.pcpColsStart !== undefined && cIdx >= spec.pcpColsStart;
      if (isNonBillable) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      } else if (isPcpCol) {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: isZebra ? 'FFFFFBEB' : 'FFFEFCE8' },
        };
      } else if (isZebra) {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: hexToArgb(profile.tintHex) },
        };
      }

      cell.alignment = {
        vertical: 'middle',
        horizontal: spec.centerCols.has(cIdx)
          ? 'center'
          : typeof val === 'number'
          ? 'right'
          : 'left',
        wrapText: spec.wrapCols.has(cIdx),
      };
      applyThinBorder(cell);
    });

    excelRow.height = Math.max(20, maxLines * 14);
  });

  // Totals Footer Row
  const totRowIdx = headerRowIdx + 1 + spec.rows.length;
  const totRow = ws.getRow(totRowIdx);
  totRow.height = 24;
  spec.totalsRow.forEach((val, cIdx) => {
    const cell = totRow.getCell(cIdx + 1);
    cell.value = val;
    cell.font = {
      name: 'Calibri',
      size: 10,
      bold: true,
      color: { argb: 'FFFFFFFF' },
    };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: hexToArgb(profile.primaryHex) },
    };
    cell.alignment = {
      vertical: 'middle',
      horizontal: spec.centerCols.has(cIdx) ? 'center' : 'left',
    };
    applyThinBorder(cell, hexToArgb(profile.secondaryHex));
  });

  // Set column widths
  spec.colWidths.forEach((w, idx) => {
    ws.getColumn(idx + 1).width = w;
  });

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
  const wsSummary = wb.addWorksheet('Resumo Atendimentos');
  const summaryRows = Array.from(summaryMap.values()).map((s) => [
    s.empresa,
    s.tipoCheck,
    s.count,
    formatMinutesToHHMM(s.durMin),
    formatMinutesToHHMM(s.heMin),
    Number(formatMinutesToDecimalHours(s.heMin)),
  ]);
  styleSimpleWorkbookSheet(
    wsSummary,
    profile,
    `${profile.displayName} — RESUMO DE ATENDIMENTOS`,
    `Base: ${baseLabel} · Período: ${monthLabel}`,
    ['Empresa', 'Tipo de Atendimento', 'Quantidade', 'Duração Total', 'HE Geral (HH:MM)', 'HE Geral (Decimal)'],
    summaryRows,
    wb,
    impactoPng,
    companyPng,
    [
      'TOTAL',
      '',
      report.totals.count,
      formatMinutesToHHMM(report.totals.durationMinutes),
      formatMinutesToHHMM(report.totals.heGeralMinutes),
      Number(formatMinutesToDecimalHours(report.totals.heGeralMinutes)),
    ]
  );

  // Sheet 3 (Internal PCP only): HE Individual por Mecânico
  if (variant === 'COMPLETO_PCP') {
    const wsMech = wb.addWorksheet('HE por Mecânico');
    const mechRows = report.mechanicColumns.map((m) => [
      m.codImp,
      m.name,
      formatMinutesToHHMM(m.totalMinutes),
      Number(formatMinutesToDecimalHours(m.totalMinutes)),
    ]);
    styleSimpleWorkbookSheet(
      wsMech,
      profile,
      `${profile.displayName} — HORAS EXTRAS POR MECÂNICO`,
      `Controle Interno PCP · Base: ${baseLabel} · ${monthLabel}`,
      ['Cód. IMP', 'Mecânico', 'HE Total (HH:MM)', 'HE Total (Decimal)'],
      mechRows,
      wb,
      impactoPng,
      companyPng
    );
  }

  const slug = `${baseLabel}_${companyLabel}_${options.monthFilter || options.periodLabel}_${
    variant === 'CLIENTE' ? 'CLIENTE' : 'COMPLETO_PCP'
  }`.replace(/[^a-zA-Z0-9_-]/g, '_');

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  downloadBlob(blob, `RELATORIO_COBRANCA_${slug}.xlsx`);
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

export async function exportHandoversToExcel(
  records: HandoverRecord[],
  companiesCatalog: CompanyItem[],
  periodLabel: string,
  monthlyOptions?: { monthFilter: string; mechanicFilterKey: string; companyFilter?: string }
): Promise<void> {
  const profile = resolveEffectiveCompanyForReport(
    monthlyOptions?.companyFilter || 'TODAS',
    records,
    companiesCatalog
  );
  const [impactoPng, companyPng] = await Promise.all([
    getImpactoLogoPngDataUrl(),
    Promise.resolve(getCompanyLogoPngDataUrl(profile)),
  ]);

  const wb = new ExcelJS.Workbook();
  wb.creator = 'IMPACTO MNT';
  wb.created = new Date();

  // Sheet 1: Passagens de Serviço
  const ws1 = wb.addWorksheet('Passagens de Serviço');
  styleSimpleWorkbookSheet(
    ws1,
    profile,
    `${profile.displayName} — PASSAGENS DE SERVIÇO`,
    `Período: ${periodLabel} · ${records.length} registros`,
    [
      'Data',
      'Base',
      'Empresa',
      'OS / WO',
      'Matrícula',
      'Voo',
      'Check',
      'Entrada',
      'Saída',
      'Duração',
      'HE Geral',
      'HH (Decimal)',
      'Serviços Adicionais',
      'Release',
      'Situação',
      'Onde Parou',
      'Pendências',
      'Resp. Continuação',
      'Equipe',
      'Cobrar',
      'Auditoria',
    ],
    records.map((r) => [
      r.data,
      r.base,
      r.empresa,
      extractOsNumbersFromHandover(r),
      r.matricula,
      r.voo || '-',
      r.tipoCheck || '-',
      r.entradaReal,
      r.saidaReal,
      formatMinutesToHHMM(r.durationMinutes),
      formatMinutesToHHMM(getTotalOvertimeMinutesFromRecord(r)),
      Number(formatMinutesToDecimalHours(r.totalManHoursMinutes)),
      r.additionalServices || '-',
      r.releaseNum || '-',
      SERVICE_STAGE_LABELS[r.serviceStage],
      r.whereStopped || '-',
      r.pendenciasProximoTurno || '-',
      r.nextResponsibleName || '-',
      r.teamNames.map((n, i) => `${n} (${r.teamCodes[i] || '-'})`).join('; '),
      r.billable || 'SIM',
      r.approvalStatus,
    ]),
    wb,
    impactoPng,
    companyPng
  );

  // Sheet 2: Produtividade por Mecânico
  const ws2 = wb.addWorksheet('Horas por Mecânico');
  styleSimpleWorkbookSheet(
    ws2,
    profile,
    `${profile.displayName} — HORAS POR MECÂNICO`,
    `Período: ${periodLabel}`,
    [
      'Cód. IMP',
      'Mecânico',
      'Atendimentos',
      'Horas Normais',
      'Horas Normais (Dec)',
      'Hora Extra',
      'Total (Dec)',
      'Empresas Atendidas',
    ],
    buildMechanicSummaries(records).map((m) => [
      m.codImp,
      m.name,
      m.handoversCount,
      formatMinutesToHHMM(m.regularMinutes),
      Number(formatMinutesToDecimalHours(m.regularMinutes)),
      formatMinutesToHHMM(m.overtimeMinutes),
      Number(formatMinutesToDecimalHours(m.totalMinutes)),
      m.companies.join(', '),
    ]),
    wb,
    impactoPng,
    companyPng
  );

  // Sheet 3: Mensal por Mecânico (Dia a Dia)
  const dailyRows = buildMechanicDailyRows(
    records,
    monthlyOptions?.monthFilter || '',
    monthlyOptions?.mechanicFilterKey || 'TODOS'
  );
  const totalDailyReg = dailyRows.reduce((acc, r) => acc + r.regularMinutes, 0);
  const totalDailyOt = dailyRows.reduce((acc, r) => acc + r.overtimeMinutes, 0);
  const totalDailyAll = dailyRows.reduce((acc, r) => acc + r.totalMinutes, 0);

  const ws3 = wb.addWorksheet('Mensal Mecânico Dia a Dia');
  styleSimpleWorkbookSheet(
    ws3,
    profile,
    `${profile.displayName} — EXTRATO MENSAL POR MECÂNICO`,
    `Período: ${monthlyOptions?.monthFilter || periodLabel}`,
    [
      'Data',
      'Cód. IMP',
      'Mecânico',
      'Base',
      'Empresa',
      'Matrícula',
      'Voo',
      'Release',
      'Horário',
      'H. Normais',
      'H. Extra',
      'Total (HH:MM)',
      'Total (Dec)',
      'Auditoria',
    ],
    dailyRows.map((d) => [
      d.data,
      d.codImp,
      d.mechanicName,
      d.base,
      d.empresa,
      d.matricula,
      d.voo || '-',
      d.releaseNum || '-',
      `${d.entradaReal}-${d.saidaReal}`,
      formatMinutesToHHMM(d.regularMinutes),
      formatMinutesToHHMM(d.overtimeMinutes),
      formatMinutesToHHMM(d.totalMinutes),
      Number(formatMinutesToDecimalHours(d.totalMinutes)),
      d.approvalStatus,
    ]),
    wb,
    impactoPng,
    companyPng,
    [
      'SOMATÓRIA',
      '',
      `${dailyRows.length} passagens`,
      '',
      '',
      '',
      '',
      '',
      '',
      formatMinutesToHHMM(totalDailyReg),
      formatMinutesToHHMM(totalDailyOt),
      formatMinutesToHHMM(totalDailyAll),
      Number(formatMinutesToDecimalHours(totalDailyAll)),
      '',
    ]
  );

  // Sheet 4: Homem-Hora por Empresa
  const ws4 = wb.addWorksheet('Homem-Hora Empresas');
  styleSimpleWorkbookSheet(
    ws4,
    profile,
    `${profile.displayName} — HOMEM-HORA POR EMPRESA`,
    `Período: ${periodLabel}`,
    ['Empresa', 'Código', 'Atendimentos', 'Horas Aeronave (Dec)', 'Homem-Hora (Dec)', 'Hora Extra (Dec)'],
    buildCompanyBillingSummaries(records, companiesCatalog).map((c) => [
      c.empresa,
      c.code,
      c.handoversCount,
      Number(formatMinutesToDecimalHours(c.serviceDurationMinutes)),
      Number(formatMinutesToDecimalHours(c.manHoursMinutes)),
      Number(formatMinutesToDecimalHours(c.overtimeMinutes)),
    ]),
    wb,
    impactoPng,
    companyPng
  );

  const safeSlug = periodLabel.replace(/[^a-zA-Z0-9_-]/g, '_');
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  downloadBlob(blob, `IMPACTO_MNT_Relatorio_${safeSlug}.xlsx`);
}

export async function exportHandoversToPdf(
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
    companyFilter?: string;
    layoutPreference?: ReportLayoutPreference;
  }
): Promise<void> {
  const profile = resolveEffectiveCompanyForReport(
    monthlyOptions?.companyFilter || 'TODAS',
    records,
    companiesCatalog
  );
  const [impactoPng, companyPng] = await Promise.all([
    getImpactoLogoPngDataUrl(),
    Promise.resolve(getCompanyLogoPngDataUrl(profile)),
  ]);

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const nowStr = new Date().toLocaleString('pt-BR');
  const pageWidth = 297;

  // Branded Top Banner with IMPACTO MNT logo (left), Company Title (center), Airline logo (right)
  doc.setFillColor(...profile.primaryRgb);
  doc.rect(0, 0, pageWidth, 26, 'F');
  doc.setFillColor(...profile.accentRgb);
  doc.rect(0, 26, pageWidth, 1.5, 'F');

  if (impactoPng) {
    doc.addImage(impactoPng, 'PNG', 8, 3.5, 52, 13.5);
  }
  if (companyPng) {
    doc.addImage(companyPng, 'PNG', pageWidth - 60, 3.5, 52, 13.5);
  }

  const baseFilter = monthlyOptions?.baseFilter || 'TODAS';
  const monthLabel = formatMonthUpperPt(monthlyOptions?.monthFilter || '', periodLabel);

  const modelTitle =
    model === 'MENSAL_COBRANCA_UNIFICADO'
      ? profile.buildReportTitle(baseFilter, (monthlyOptions?.companyFilter || 'TODAS') === 'TODAS')
      : model === 'PASSAGEM_OPERACIONAL'
      ? 'RELATÓRIO OPERACIONAL DE PASSAGENS E CONTINUIDADE'
      : model === 'PRODUTIVIDADE_MECANICO'
      ? 'RELATÓRIO CONSOLIDADO POR MECÂNICO'
      : model === 'MENSAL_MECANICO_DIARIO'
      ? `EXTRATO MENSAL POR MECÂNICO — ${(monthlyOptions?.mechanicLabel || 'Todos').toUpperCase()}`
      : 'RELATÓRIO CONSOLIDADO DE HOMEM-HORA POR EMPRESA';

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text(modelTitle, pageWidth / 2, 11, { align: 'center', maxWidth: 162 });

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `${IMPACTO_BRAND.name}  ·  Ref: ${monthLabel}  ·  Emitido: ${nowStr}`,
    pageWidth / 2,
    21,
    { align: 'center' }
  );

  // Filter info strip
  doc.setFillColor(...profile.tintRgb);
  doc.rect(8, 29.5, pageWidth - 16, 7.5, 'F');
  doc.setTextColor(30, 41, 59);
  doc.setFontSize(8);
  doc.text(
    `Filtro: ${filterSummary} (${records.length} registro(s))  ·  Operador: ${profile.displayName} (${profile.shortCode})`,
    11,
    34.5
  );

  const headFill = profile.primaryRgb;

  if (model === 'MENSAL_COBRANCA_UNIFICADO') {
    const unified = buildUnifiedMonthlyBillingData(
      records,
      monthlyOptions?.mechanicsCatalog || [],
      {
        monthFilter: monthlyOptions?.monthFilter || '',
        baseFilter,
        variant: 'CLIENTE',
      }
    );

    const effectiveLayoutKey: CompanyReportLayoutKey =
      monthlyOptions?.layoutPreference === 'UNIFICADO'
        ? 'UNIFICADO'
        : profile.layoutKey;

    if (effectiveLayoutKey === 'ATLAS') {
      autoTable(doc, {
        startY: 40,
        styles: { fontSize: 6.5, cellPadding: 1.5 },
        headStyles: { fillColor: headFill },
        footStyles: { fillColor: profile.tintRgb, textColor: [15, 23, 42], fontStyle: 'bold' },
        head: [[
          'DATA', "Nº O'S", 'AERONAVE', 'VOO CHEG.', 'VOO SAÍDA', 'SERVIÇO EXEC.',
          'MEC 1 / MEC 2', 'HE SCHED', 'HE MANUT', 'ADICIONAIS', 'OBSERVAÇÃO', 'INICIO', 'TÉRMINO', 'DUR.',
        ]],
        body: unified.rows.map((r) => [
          r.dataFormatted,
          r.osNumbers,
          r.matricula,
          r.arrInfo,
          r.depInfo,
          r.tipoCheck,
          [r.mechanics[0], r.mechanics[1]].filter((m) => m !== 'N/A').join(' / ') || '-',
          formatMinutesToHHMM(r.overtimeScheduleMinutes),
          formatMinutesToHHMM(r.overtimeMaintenanceMinutes),
          r.additionalServices,
          r.resumo.slice(0, 120),
          r.inicio,
          r.termino,
          formatMinutesToHHMM(r.durationMinutes),
        ]),
        foot: [[
          'TOTAIS', `${unified.totals.count} SVÇ`, '', '', '', '', '',
          formatMinutesToHHMM(unified.totals.overtimeScheduleMinutes),
          formatMinutesToHHMM(unified.totals.overtimeMaintenanceMinutes),
          '', '', '', '',
          formatMinutesToHHMM(unified.totals.durationMinutes),
        ]],
      });
    } else if (effectiveLayoutKey === 'KALITTA') {
      autoTable(doc, {
        startY: 40,
        styles: { fontSize: 6.8, cellPadding: 1.5 },
        headStyles: { fillColor: headFill },
        footStyles: { fillColor: profile.tintRgb, textColor: [15, 23, 42], fontStyle: 'bold' },
        head: [[
          'DATA', "Nº O'S", 'AERONAVE', 'SERVIÇO EXEC.', 'MCC 1', 'MCC 2',
          'HE ATRASO', 'HE MANUT.', 'ADICIONAIS', 'INICIO', 'TÉRMINO', 'RESUMO',
        ]],
        body: unified.rows.map((r) => [
          r.dataFormatted,
          r.osNumbers,
          r.matricula,
          r.tipoCheck,
          r.mechanics[0],
          r.mechanics[1],
          formatMinutesToHHMM(r.overtimeScheduleMinutes),
          formatMinutesToHHMM(r.overtimeMaintenanceMinutes),
          r.additionalServices,
          r.inicio,
          r.termino,
          r.resumo.slice(0, 130),
        ]),
        foot: [[
          'TOTAIS', `${unified.totals.count} SVÇ`, '', '', '', '',
          formatMinutesToHHMM(unified.totals.overtimeScheduleMinutes),
          formatMinutesToHHMM(unified.totals.overtimeMaintenanceMinutes),
          '', '', '', '',
        ]],
      });
    } else if (effectiveLayoutKey === 'ORBITAL_WAMOS') {
      autoTable(doc, {
        startY: 40,
        styles: { fontSize: 6.8, cellPadding: 1.5 },
        headStyles: { fillColor: headFill },
        footStyles: { fillColor: profile.tintRgb, textColor: [15, 23, 42], fontStyle: 'bold' },
        head: [[
          'DATA', "Nº O'S", 'AERONAVE', 'CHECK:', 'TEC 1', 'TEC 2',
          "TAREFAS NA O'S", 'ITENS MANUT.', 'INICIO', 'TÉRMINO', 'OVERTIME', 'RESUMO',
        ]],
        body: unified.rows.map((r) => [
          r.dataFormatted,
          r.osNumbers,
          r.matricula,
          r.tipoCheck,
          r.mechanics[0],
          r.mechanics[1],
          r.record.whereStopped || 'N/A',
          r.additionalServices !== 'N/A' ? r.additionalServices : '0',
          r.inicio,
          r.termino,
          formatMinutesToHHMM(r.heGeralMinutes),
          r.resumo.slice(0, 130),
        ]),
        foot: [[
          'TOTAL DE ITENS', String(unified.totals.count), '', '', '', '', '', '', '', '',
          formatMinutesToHHMM(unified.totals.heGeralMinutes),
          '',
        ]],
      });
    } else if (effectiveLayoutKey === 'KOREAN_AVION') {
      autoTable(doc, {
        startY: 40,
        styles: { fontSize: 6.8, cellPadding: 1.5 },
        headStyles: { fillColor: headFill },
        footStyles: { fillColor: profile.tintRgb, textColor: [15, 23, 42], fontStyle: 'bold' },
        head: [[
          'DATA', "Nº O'S", 'AERONAVE', 'VOO ARR', 'VOO DEP', 'SERVIÇO EXEC.',
          'MCC 1..4', 'HE A COBRAR (HH 2)', 'OBSERVAÇÃO', 'INICIO', 'TÉRMINO',
        ]],
        body: unified.rows.map((r) => [
          r.dataFormatted,
          r.osNumbers,
          r.matricula,
          r.arrInfo,
          r.depInfo,
          r.tipoCheck,
          r.mechanics.slice(0, 4).filter((m) => m !== 'N/A').join(', ') || '-',
          formatMinutesToHHMM(r.heGeralMinutes),
          r.resumo.slice(0, 130),
          r.inicio,
          r.termino,
        ]),
        foot: [[
          'TOTAL DE HE', `${unified.totals.count} atend.`, '', '', '', '', '',
          formatMinutesToHHMM(unified.totals.heGeralMinutes),
          '', '', '',
        ]],
      });
    } else {
      // EUROATLANTIC or UNIFICADO
      autoTable(doc, {
        startY: 40,
        styles: { fontSize: 6.8, cellPadding: 1.5 },
        headStyles: { fillColor: headFill },
        footStyles: { fillColor: profile.tintRgb, textColor: [15, 23, 42], fontStyle: 'bold' },
        head: [[
          'DATA',
          effectiveLayoutKey === 'EUROATLANTIC' ? 'CHECK:' : 'BASE / CIA',
          "Nº O'S",
          'AERONAVE',
          'ARR / DEP',
          'MECÂNICOS (QTD)',
          'INICIO - TÉRMINO',
          'DUR.',
          'HE GERAL',
          'ADICIONAIS',
          'RESUMO',
        ]],
        body: unified.rows.map((row) => [
          row.dataFormatted,
          effectiveLayoutKey === 'EUROATLANTIC'
            ? row.tipoCheck
            : `${row.base} / ${row.empresa}`,
          row.osNumbers,
          row.matricula,
          `${row.arrInfo} / ${row.depInfo}`,
          `${row.mechanics.filter((m) => m !== 'N/A').slice(0, 4).join(', ')}${
            row.quantMec > 4 ? ` +${row.quantMec - 4}` : ''
          } (${row.quantMec})`,
          `${row.inicio}-${row.termino}`,
          formatMinutesToHHMM(row.durationMinutes),
          formatMinutesToHHMM(row.heGeralMinutes),
          row.additionalServices,
          row.resumo.slice(0, 140),
        ]),
        foot: [[
          'TOTAIS',
          `${unified.totals.count} itens`,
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
    }
  } else if (model === 'PASSAGEM_OPERACIONAL') {
    autoTable(doc, {
      startY: 40,
      styles: { fontSize: 7.5, cellPadding: 2 },
      headStyles: { fillColor: headFill },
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
      startY: 40,
      styles: { fontSize: 8.5, cellPadding: 2.5 },
      headStyles: { fillColor: headFill },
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
      startY: 40,
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: headFill },
      footStyles: { fillColor: profile.tintRgb, textColor: [15, 23, 42], fontStyle: 'bold' },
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
      startY: 40,
      styles: { fontSize: 8.5, cellPadding: 2.5 },
      headStyles: { fillColor: headFill },
      footStyles: { fillColor: profile.tintRgb, textColor: [15, 23, 42], fontStyle: 'bold' },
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

  const safeSlug = `${model}_${profile.shortCode}_${periodLabel}`.replace(
    /[^a-zA-Z0-9_-]/g,
    '_'
  );
  doc.save(`IMPACTO_MNT_${safeSlug}.pdf`);
}
