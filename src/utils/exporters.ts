import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { SERVICE_STAGE_LABELS } from '../data/catalogDefaults';
import { CompanyItem, HandoverRecord } from '../types/handover';
import { formatMinutesToDecimalHours, formatMinutesToHHMM } from './handoverLogic';

export type ReportModelType =
  | 'PASSAGEM_OPERACIONAL'
  | 'PRODUTIVIDADE_MECANICO'
  | 'FATURAMENTO_EMPRESA'
  | 'MENSAL_MECANICO_DIARIO';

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
  hourlyRate: number;
  estimatedTotal: number;
}

export function buildMechanicSummaries(records: HandoverRecord[]): MechanicSummaryRow[] {
  const map = new Map<string, MechanicSummaryRow>();
  for (const r of records) {
    r.teamCodes.forEach((code, idx) => {
      const name = r.teamNames[idx] || `Mecânico ${code}`;
      const key = `${code}::${name}`;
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
      existing.overtimeMinutes += r.overtimeMinutes;
      existing.totalMinutes += r.durationMinutes + r.overtimeMinutes;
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

    r.teamCodes.forEach((code, idx) => {
      const name = r.teamNames[idx] || `Mecânico ${code}`;
      const key = `${code}::${name}`;
      if (mechanicFilterKey !== 'TODOS' && key !== mechanicFilterKey) return;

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
        overtimeMinutes: r.overtimeMinutes,
        totalMinutes: r.durationMinutes + r.overtimeMinutes,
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
  const rateMap = new Map<string, { code: string; hourlyRate: number }>();
  for (const c of companiesCatalog) {
    rateMap.set(c.name.toLowerCase(), { code: c.code, hourlyRate: c.hourlyRate });
  }

  const map = new Map<string, CompanyBillingRow>();
  for (const r of records) {
    const key = r.empresa;
    const cat = rateMap.get(key.toLowerCase());
    const hourlyRate = cat?.hourlyRate ?? 0;
    const existing = map.get(key) || {
      empresa: key,
      code: cat?.code ?? '-',
      handoversCount: 0,
      serviceDurationMinutes: 0,
      manHoursMinutes: 0,
      overtimeMinutes: 0,
      hourlyRate,
      estimatedTotal: 0,
    };
    existing.handoversCount += 1;
    existing.serviceDurationMinutes += r.durationMinutes;
    existing.manHoursMinutes += r.totalManHoursMinutes;
    existing.overtimeMinutes += r.overtimeMinutes;
    const billableHours = (r.totalManHoursMinutes + r.overtimeMinutes * r.teamCodes.length) / 60;
    existing.estimatedTotal += billableHours * hourlyRate;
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
    Matricula: r.matricula,
    Voo: r.voo,
    Tipo_AC: r.tipoAc,
    Check: r.tipoCheck,
    Entrada: r.entradaReal,
    Saida: r.saidaReal,
    Duracao_HHMM: formatMinutesToHHMM(r.durationMinutes),
    Hora_Extra: r.horaExtra || '00:00',
    Homem_Hora_HH: Number(formatMinutesToDecimalHours(r.totalManHoursMinutes)),
    Release: r.releaseNum,
    Situacao: SERVICE_STAGE_LABELS[r.serviceStage],
    Onde_Parou: r.whereStopped,
    Pendencias: r.pendenciasProximoTurno,
    Resp_Continuacao: r.nextResponsibleName,
    Equipe: r.teamNames.map((n, i) => `${n} (${r.teamCodes[i] || '-'})`).join('; '),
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

  // Sheet 4: Faturamento por Empresa
  const compRows = buildCompanyBillingSummaries(records, companiesCatalog).map((c) => ({
    Empresa: c.empresa,
    Codigo: c.code,
    Atendimentos: c.handoversCount,
    Horas_Aeronave_Dec: Number(formatMinutesToDecimalHours(c.serviceDurationMinutes)),
    Total_Homem_Hora_Dec: Number(formatMinutesToDecimalHours(c.manHoursMinutes)),
    Hora_Extra_Dec: Number(formatMinutesToDecimalHours(c.overtimeMinutes)),
    Tarifa_HH_BRL: c.hourlyRate,
    Total_Estimado_BRL: Number(c.estimatedTotal.toFixed(2)),
  }));
  const ws4 = XLSX.utils.json_to_sheet(compRows);
  XLSX.utils.book_append_sheet(wb, ws4, 'Faturamento Empresas');

  const safeSlug = periodLabel.replace(/[^a-zA-Z0-9_-]/g, '_');
  XLSX.writeFile(wb, `IMPACTO_MNT_Relatorio_${safeSlug}.xlsx`);
}

export function exportHandoversToPdf(
  model: ReportModelType,
  records: HandoverRecord[],
  companiesCatalog: CompanyItem[],
  periodLabel: string,
  filterSummary: string,
  monthlyOptions?: { monthFilter: string; mechanicFilterKey: string; mechanicLabel: string }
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
    model === 'PASSAGEM_OPERACIONAL'
      ? 'Modelo 1: Relatório Operacional de Passagens e Continuidade'
      : model === 'PRODUTIVIDADE_MECANICO'
      ? 'Modelo 2: Relatório Consolidado por Mecânico'
      : model === 'MENSAL_MECANICO_DIARIO'
      ? `Modelo 3: Extrato Mensal por Mecânico (Dia a Dia) — ${
          monthlyOptions?.mechanicLabel || 'Todos'
        } · Mês ${monthlyOptions?.monthFilter || 'Todos'}`
      : 'Modelo 4: Relatório de Faturamento e Homem-Hora por Empresa';

  doc.text(`${modelTitle}  |  Período: ${periodLabel}  |  Emitido: ${nowStr}`, 14, 17);

  doc.setTextColor(30, 41, 59);
  doc.setFontSize(8.5);
  doc.text(`Filtro aplicado: ${filterSummary} (${records.length} registros)`, 14, 28);

  if (model === 'PASSAGEM_OPERACIONAL') {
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
    const totalBilling = compRows.reduce((acc, c) => acc + c.estimatedTotal, 0);
    autoTable(doc, {
      startY: 32,
      styles: { fontSize: 8.5, cellPadding: 2.5 },
      headStyles: { fillColor: [15, 76, 129] },
      head: [[
        'Empresa', 'Cód.', 'Atendimentos', 'Horas Aeronave',
        'Homem-Hora (HH)', 'Hora Extra', 'Tarifa/HH (R$)', 'Faturamento Estimado (R$)',
      ]],
      body: compRows.map((c) => [
        c.empresa,
        c.code,
        String(c.handoversCount),
        formatMinutesToDecimalHours(c.serviceDurationMinutes),
        formatMinutesToDecimalHours(c.manHoursMinutes),
        formatMinutesToDecimalHours(c.overtimeMinutes),
        c.hourlyRate.toLocaleString('pt-BR', { minimumFractionDigits: 2 }),
        c.estimatedTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2 }),
      ]),
      foot: [[
        'TOTAL GERAL', '', String(records.length), '', '', '', '',
        `R$ ${totalBilling.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
      ]],
    });
  }

  const safeSlug = `${model}_${periodLabel}`.replace(/[^a-zA-Z0-9_-]/g, '_');
  doc.save(`IMPACTO_MNT_${safeSlug}.pdf`);
}
