import React, { useMemo, useState } from 'react';
import { AlertTriangle, Download, FileSpreadsheet, FileText } from 'lucide-react';
import { SERVICE_STAGE_LABELS } from '../data/catalogDefaults';
import { BaseItem, CompanyItem, HandoverRecord, UserProfile } from '../types/handover';
import {
  buildCompanyBillingSummaries,
  buildMechanicDailyRows,
  buildMechanicDailySubtotals,
  buildMechanicSummaries,
  exportHandoversToExcel,
  exportHandoversToPdf,
  ReportModelType,
} from '../utils/exporters';
import { formatMinutesToDecimalHours, formatMinutesToHHMM } from '../utils/handoverLogic';

interface ReportsAndDashboardViewProps {
  currentUser: UserProfile;
  handovers: HandoverRecord[];
  companies: CompanyItem[];
  bases: BaseItem[];
  onGoToApproval: () => void;
}

function getCurrentMonthString(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export function ReportsAndDashboardView({
  currentUser,
  handovers,
  companies,
  bases,
  onGoToApproval,
}: ReportsAndDashboardViewProps) {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [baseFilter, setBaseFilter] = useState('TODAS');
  const [companyFilter, setCompanyFilter] = useState('TODAS');
  const [scopeFilter, setScopeFilter] = useState<'APROVADOS' | 'VALIDOS'>('APROVADOS');
  const [activeModel, setActiveModel] = useState<ReportModelType>('MENSAL_MECANICO_DIARIO');
  const [monthFilter, setMonthFilter] = useState(getCurrentMonthString());
  const [mechanicFilterKey, setMechanicFilterKey] = useState('TODOS');

  const uniqueBases = useMemo(
    () =>
      Array.from(
        new Set([
          ...bases.filter((b) => b.active).map((b) => b.code),
          ...handovers.map((h) => h.base).filter(Boolean),
        ])
      ).sort(),
    [bases, handovers]
  );

  const periodRecords = useMemo(() => {
    return handovers.filter((h) => {
      if (dateFrom && h.data < dateFrom) return false;
      if (dateTo && h.data > dateTo) return false;
      if (baseFilter !== 'TODAS' && h.base !== baseFilter) return false;
      if (companyFilter !== 'TODAS' && h.empresa !== companyFilter) return false;
      return true;
    });
  }, [handovers, dateFrom, dateTo, baseFilter, companyFilter]);

  const unapprovedInPeriod = useMemo(
    () => periodRecords.filter((h) => h.approvalStatus === 'PENDENTE').length,
    [periodRecords]
  );

  const flaggedInPeriod = useMemo(
    () =>
      periodRecords.filter((h) => h.approvalStatus === 'PENDENTE' && h.auditFlagsCount > 0)
        .length,
    [periodRecords]
  );

  const reportRecords = useMemo(() => {
    if (scopeFilter === 'APROVADOS') {
      return periodRecords.filter((h) => h.approvalStatus === 'APROVADO');
    }
    return periodRecords.filter((h) => h.approvalStatus !== 'REJEITADO');
  }, [periodRecords, scopeFilter]);

  const mechanicOptions = useMemo(() => {
    const map = new Map<string, { key: string; label: string }>();
    for (const r of reportRecords) {
      r.teamCodes.forEach((code, idx) => {
        const name = r.teamNames[idx] || `Mecânico ${code}`;
        const key = `${code}::${name}`;
        if (!map.has(key)) {
          map.set(key, { key, label: `${name} (IMP ${code})` });
        }
      });
    }
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [reportRecords]);

  const mechanicRows = useMemo(
    () => buildMechanicSummaries(reportRecords),
    [reportRecords]
  );

  const dailyMechanicRows = useMemo(
    () => buildMechanicDailyRows(reportRecords, monthFilter, mechanicFilterKey),
    [reportRecords, monthFilter, mechanicFilterKey]
  );

  const dailySubtotals = useMemo(
    () => buildMechanicDailySubtotals(dailyMechanicRows),
    [dailyMechanicRows]
  );

  const dailyTotals = useMemo(() => {
    const regularMinutes = dailyMechanicRows.reduce((acc, d) => acc + d.regularMinutes, 0);
    const overtimeMinutes = dailyMechanicRows.reduce((acc, d) => acc + d.overtimeMinutes, 0);
    const totalMinutes = dailyMechanicRows.reduce((acc, d) => acc + d.totalMinutes, 0);
    return { regularMinutes, overtimeMinutes, totalMinutes };
  }, [dailyMechanicRows]);

  const companyRows = useMemo(
    () => buildCompanyBillingSummaries(reportRecords, companies),
    [reportRecords, companies]
  );

  const totals = useMemo(() => {
    const durationMin = reportRecords.reduce((acc, r) => acc + r.durationMinutes, 0);
    const manHoursMin = reportRecords.reduce((acc, r) => acc + r.totalManHoursMinutes, 0);
    const overtimeMin = reportRecords.reduce((acc, r) => acc + r.overtimeMinutes, 0);
    const billingTotal = companyRows.reduce((acc, c) => acc + c.estimatedTotal, 0);
    return { durationMin, manHoursMin, overtimeMin, billingTotal };
  }, [reportRecords, companyRows]);

  const maxCompanyMinutes = useMemo(
    () => Math.max(1, ...companyRows.map((c) => c.manHoursMinutes)),
    [companyRows]
  );

  const maxMechMinutes = useMemo(
    () => Math.max(1, ...mechanicRows.map((m) => m.totalMinutes)),
    [mechanicRows]
  );

  const selectedMechanicLabel =
    mechanicFilterKey === 'TODOS'
      ? 'Todos os Mecânicos'
      : mechanicOptions.find((m) => m.key === mechanicFilterKey)?.label || mechanicFilterKey;

  const periodLabel =
    activeModel === 'MENSAL_MECANICO_DIARIO' && monthFilter
      ? monthFilter
      : `${dateFrom || 'Inicio'}_a_${dateTo || 'Atual'}`;
  const filterSummary = `Base: ${baseFilter} · Empresa: ${companyFilter} · Escopo: ${
    scopeFilter === 'APROVADOS' ? 'Somente Aprovados' : 'Aprovados + Pendentes'
  }`;

  const canValidate = currentUser.role === 'aprovador' || currentUser.role === 'admin';

  return (
    <div className="space-y-6 pb-20 lg:pb-8">
      {/* Filter & Export Header */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Painel Gerencial, Produtividade e Faturamento
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Apuração de horas por mecânico (mensal e dia a dia), Homem-Hora por empresa e exportação em PDF e Excel.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={reportRecords.length === 0}
              onClick={() =>
                exportHandoversToPdf(
                  activeModel,
                  reportRecords,
                  companies,
                  periodLabel,
                  filterSummary,
                  {
                    monthFilter,
                    mechanicFilterKey,
                    mechanicLabel: selectedMechanicLabel,
                  }
                )
              }
              className="min-h-[44px] px-4 py-2 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] disabled:opacity-40 rounded-xl flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <FileText className="w-4 h-4" />
              <span>Exportar PDF (Modelo Selecionado)</span>
            </button>
            <button
              type="button"
              disabled={reportRecords.length === 0}
              onClick={() =>
                exportHandoversToExcel(reportRecords, companies, periodLabel, {
                  monthFilter,
                  mechanicFilterKey,
                })
              }
              className="min-h-[44px] px-4 py-2 text-xs font-semibold text-emerald-900 bg-emerald-100 hover:bg-emerald-200 disabled:opacity-40 rounded-xl flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Exportar Excel (.xlsx)</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 pt-2 border-t border-slate-100">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Data Inicial</label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full min-h-[42px] px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Data Final</label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full min-h-[42px] px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Base</label>
            <select
              value={baseFilter}
              onChange={(e) => setBaseFilter(e.target.value)}
              className="w-full min-h-[42px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="TODAS">Todas Bases</option>
              {uniqueBases.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Empresa</label>
            <select
              value={companyFilter}
              onChange={(e) => setCompanyFilter(e.target.value)}
              className="w-full min-h-[42px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="TODAS">Todas Empresas</option>
              {companies.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Validação</label>
            <select
              value={scopeFilter}
              onChange={(e) => setScopeFilter(e.target.value as 'APROVADOS' | 'VALIDOS')}
              className="w-full min-h-[42px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="APROVADOS">Somente Aprovados</option>
              <option value="VALIDOS">Incluir Pendentes</option>
            </select>
          </div>
        </div>

        {unapprovedInPeriod > 0 && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-amber-900">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700" />
              <span>
                Existem <strong>{unapprovedInPeriod}</strong> registro(s) pendente(s) de validação neste período
                {flaggedInPeriod > 0 ? ` (${flaggedInPeriod} com alertas de duplicidade/divergência)` : ''}.
              </span>
            </div>
            {canValidate && (
              <button
                type="button"
                onClick={onGoToApproval}
                className="self-start sm:self-auto px-3 py-1.5 font-semibold text-amber-950 bg-amber-200/80 hover:bg-amber-200 rounded-lg cursor-pointer whitespace-nowrap"
              >
                Revisar na Auditoria
              </button>
            )}
          </div>
        )}
      </section>

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500 font-medium">Atendimentos no Relatório</div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {reportRecords.length}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {scopeFilter === 'APROVADOS' ? 'Apenas validados' : 'Aprovados + pendentes'}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500 font-medium">Horas de Aeronave</div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {formatMinutesToDecimalHours(totals.durationMin)}h
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums mt-1">
            {formatMinutesToHHMM(totals.durationMin)} acumulados
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500 font-medium">Total Homem-Hora (HH)</div>
          <div className="text-2xl font-bold text-[#0F4C81] tabular-nums mt-1">
            {formatMinutesToDecimalHours(totals.manHoursMin)}h
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums mt-1">
            Extra turno: {formatMinutesToHHMM(totals.overtimeMin)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500 font-medium">Faturamento Estimado</div>
          <div className="text-2xl font-bold text-emerald-700 tabular-nums mt-1">
            R$ {totals.billingTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div className="text-xs text-slate-500 mt-1">Baseado na tarifa/HH cadastrada</div>
        </div>
      </div>

      {/* Visual Breakdown Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900">
            Homem-Hora por Empresa (Top 8)
          </h3>
          {companyRows.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              Sem registros válidos no filtro atual.
            </p>
          ) : (
            <div className="space-y-3">
              {companyRows.slice(0, 8).map((c) => {
                const pct = Math.round((c.manHoursMinutes / maxCompanyMinutes) * 100);
                return (
                  <div key={c.empresa} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-800 truncate pr-2">
                        {c.empresa}
                      </span>
                      <span className="font-mono tabular-nums text-slate-700 shrink-0">
                        {formatMinutesToDecimalHours(c.manHoursMinutes)}h ({c.handoversCount} atend.)
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#0F4C81] rounded-full"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900">
            Horas Trabalhadas por Mecânico (Top 8)
          </h3>
          {mechanicRows.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              Sem registros válidos no filtro atual.
            </p>
          ) : (
            <div className="space-y-3">
              {mechanicRows.slice(0, 8).map((m) => {
                const pct = Math.round((m.totalMinutes / maxMechMinutes) * 100);
                return (
                  <div key={`${m.codImp}-${m.name}`} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-800 truncate pr-2">
                        {m.name} <span className="font-mono text-slate-500">(IMP {m.codImp})</span>
                      </span>
                      <span className="font-mono tabular-nums text-slate-700 shrink-0">
                        {formatMinutesToHHMM(m.totalMinutes)} ({formatMinutesToDecimalHours(m.totalMinutes)}h)
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-700 rounded-full"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Report Model Selector & Data Table */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl">
            {(
              [
                { id: 'MENSAL_MECANICO_DIARIO', label: 'Mensal por Mecânico (Dia a Dia)' },
                { id: 'PRODUTIVIDADE_MECANICO', label: 'Consolidado por Mecânico' },
                { id: 'FATURAMENTO_EMPRESA', label: 'Faturamento por Empresa' },
                { id: 'PASSAGEM_OPERACIONAL', label: 'Passagem Operacional' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setActiveModel(m.id)}
                className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeModel === m.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={reportRecords.length === 0}
            onClick={() =>
              exportHandoversToPdf(
                activeModel,
                reportRecords,
                companies,
                periodLabel,
                filterSummary,
                {
                  monthFilter,
                  mechanicFilterKey,
                  mechanicLabel: selectedMechanicLabel,
                }
              )
            }
            className="self-start sm:self-auto min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-[#0F4C81] bg-sky-50 hover:bg-sky-100 disabled:opacity-40 rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Baixar PDF deste modelo</span>
          </button>
        </div>

        {/* Model: Mensal por Mecânico (Dia a Dia / Passagem a Passagem) */}
        {activeModel === 'MENSAL_MECANICO_DIARIO' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Mês de Referência
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="month"
                    value={monthFilter}
                    onChange={(e) => setMonthFilter(e.target.value)}
                    className="flex-1 min-h-[40px] px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                  />
                  {monthFilter && (
                    <button
                      type="button"
                      onClick={() => setMonthFilter('')}
                      className="min-h-[40px] px-2.5 text-xs text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded-lg cursor-pointer"
                    >
                      Todos
                    </button>
                  )}
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Mecânico (Cód. IMP)
                </label>
                <select
                  value={mechanicFilterKey}
                  onChange={(e) => setMechanicFilterKey(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="TODOS">Todos os Mecânicos</option>
                  {mechanicOptions.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Daily Subtotals Summary Strip */}
            {dailySubtotals.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700">
                  Resumo Dia a Dia ({dailySubtotals.length} dia(s) com lançamento)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2">
                  {dailySubtotals.map((day) => (
                    <div
                      key={day.data}
                      className="border border-slate-200 rounded-lg p-2.5 bg-slate-50/70"
                    >
                      <div className="text-[11px] font-mono font-semibold text-slate-900 tabular-nums">
                        {day.data.split('-').reverse().join('/')}
                      </div>
                      <div className="text-xs font-mono font-bold text-[#0F4C81] tabular-nums mt-0.5">
                        {formatMinutesToHHMM(day.totalMinutes)} ({formatMinutesToDecimalHours(day.totalMinutes)}h)
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                        {day.passagensCount} passagem(ns)
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Chronological Handover-by-Handover Table with Monthly Sum */}
            {dailyMechanicRows.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                Nenhuma passagem encontrada para {selectedMechanicLabel} no período selecionado.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <th className="py-3 pr-3">Data</th>
                      <th className="py-3 pr-3">Mecânico / IMP</th>
                      <th className="py-3 pr-3">Base / Empresa</th>
                      <th className="py-3 pr-3">Matrícula / Voo</th>
                      <th className="py-3 pr-3">Horário</th>
                      <th className="py-3 pr-3 text-right">H. Normais</th>
                      <th className="py-3 pr-3 text-right">H. Extra</th>
                      <th className="py-3 pr-3 text-right">Total Passagem</th>
                      <th className="py-3 text-right">Decimal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {dailyMechanicRows.map((d) => (
                      <tr key={`${d.handoverId}-${d.codImp}-${d.mechanicName}`} className="hover:bg-slate-50/70">
                        <td className="py-2.5 pr-3 font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                          {d.data.split('-').reverse().join('/')}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-800">
                          {d.mechanicName}{' '}
                          <span className="font-mono text-slate-500">(IMP {d.codImp})</span>
                        </td>
                        <td className="py-2.5 pr-3 text-slate-700">
                          <span className="font-mono">{d.base}</span> · {d.empresa}
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-slate-900 whitespace-nowrap">
                          {d.matricula}
                          {d.voo ? ` · ${d.voo}` : ''}
                        </td>
                        <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {d.entradaReal}–{d.saidaReal}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-800">
                          {formatMinutesToHHMM(d.regularMinutes)}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-600">
                          {formatMinutesToHHMM(d.overtimeMinutes)}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono font-semibold text-[#0F4C81] tabular-nums">
                          {formatMinutesToHHMM(d.totalMinutes)}
                        </td>
                        <td className="py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          {formatMinutesToDecimalHours(d.totalMinutes)}h
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-300 bg-slate-50 text-xs font-bold text-slate-900">
                      <td className="py-3 pr-3">SOMATÓRIA DO MÊS</td>
                      <td className="py-3 pr-3" colSpan={4}>
                        {dailyMechanicRows.length} passagem(ns) · {dailySubtotals.length} dia(s)
                      </td>
                      <td className="py-3 pr-3 text-right font-mono tabular-nums">
                        {formatMinutesToHHMM(dailyTotals.regularMinutes)}
                      </td>
                      <td className="py-3 pr-3 text-right font-mono tabular-nums">
                        {formatMinutesToHHMM(dailyTotals.overtimeMinutes)}
                      </td>
                      <td className="py-3 pr-3 text-right font-mono text-[#0F4C81] tabular-nums">
                        {formatMinutesToHHMM(dailyTotals.totalMinutes)}
                      </td>
                      <td className="py-3 text-right font-mono text-emerald-700 tabular-nums">
                        {formatMinutesToDecimalHours(dailyTotals.totalMinutes)}h
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        )}

        {activeModel === 'PRODUTIVIDADE_MECANICO' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 pr-4">Cód. IMP</th>
                  <th className="py-3 pr-4">Mecânico</th>
                  <th className="py-3 pr-4 text-right">Atend.</th>
                  <th className="py-3 pr-4 text-right">Horas Normais</th>
                  <th className="py-3 pr-4 text-right">Hora Extra</th>
                  <th className="py-3 pr-4 text-right">Total (Decimal)</th>
                  <th className="py-3">Empresas Atendidas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {mechanicRows.map((m) => (
                  <tr key={`${m.codImp}-${m.name}`} className="hover:bg-slate-50/70">
                    <td className="py-3 pr-4 font-mono text-xs font-semibold text-slate-900">
                      {m.codImp}
                    </td>
                    <td className="py-3 pr-4 font-medium text-slate-900">{m.name}</td>
                    <td className="py-3 pr-4 text-right font-mono tabular-nums">
                      {m.handoversCount}
                    </td>
                    <td className="py-3 pr-4 text-right font-mono tabular-nums">
                      {formatMinutesToHHMM(m.regularMinutes)}
                    </td>
                    <td className="py-3 pr-4 text-right font-mono tabular-nums">
                      {formatMinutesToHHMM(m.overtimeMinutes)}
                    </td>
                    <td className="py-3 pr-4 text-right font-mono font-semibold text-[#0F4C81] tabular-nums">
                      {formatMinutesToDecimalHours(m.totalMinutes)}h
                    </td>
                    <td className="py-3 text-xs text-slate-600">{m.companies.join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {activeModel === 'FATURAMENTO_EMPRESA' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 pr-4">Empresa</th>
                  <th className="py-3 pr-4">Cód.</th>
                  <th className="py-3 pr-4 text-right">Atend.</th>
                  <th className="py-3 pr-4 text-right">Horas Aeronave</th>
                  <th className="py-3 pr-4 text-right">Homem-Hora (HH)</th>
                  <th className="py-3 pr-4 text-right">Tarifa/HH</th>
                  <th className="py-3 text-right">Total Estimado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {companyRows.map((c) => (
                  <tr key={c.empresa} className="hover:bg-slate-50/70">
                    <td className="py-3 pr-4 font-medium text-slate-900">{c.empresa}</td>
                    <td className="py-3 pr-4 font-mono text-xs text-slate-600">{c.code}</td>
                    <td className="py-3 pr-4 text-right font-mono tabular-nums">
                      {c.handoversCount}
                    </td>
                    <td className="py-3 pr-4 text-right font-mono tabular-nums">
                      {formatMinutesToDecimalHours(c.serviceDurationMinutes)}h
                    </td>
                    <td className="py-3 pr-4 text-right font-mono font-semibold text-[#0F4C81] tabular-nums">
                      {formatMinutesToDecimalHours(c.manHoursMinutes)}h
                    </td>
                    <td className="py-3 pr-4 text-right font-mono tabular-nums text-xs text-slate-600">
                      R$ {c.hourlyRate.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                    </td>
                    <td className="py-3 text-right font-mono font-semibold text-emerald-700 tabular-nums">
                      R$ {c.estimatedTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {activeModel === 'PASSAGEM_OPERACIONAL' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 pr-4">Data / Base</th>
                  <th className="py-3 pr-4">Matrícula / Empresa</th>
                  <th className="py-3 pr-4">Horário / HH</th>
                  <th className="py-3 pr-4">Situação / Onde Parou</th>
                  <th className="py-3 pr-4">Resp. Continuação</th>
                  <th className="py-3">Release</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {reportRecords.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="py-3 pr-4 font-mono text-xs tabular-nums">
                      {r.data} · {r.base}
                    </td>
                    <td className="py-3 pr-4 text-xs">
                      <strong className="font-mono text-slate-900">{r.matricula}</strong> · {r.empresa}
                    </td>
                    <td className="py-3 pr-4 font-mono text-xs tabular-nums">
                      {r.entradaReal}–{r.saidaReal} ({formatMinutesToDecimalHours(r.totalManHoursMinutes)}h)
                    </td>
                    <td className="py-3 pr-4 text-xs text-slate-700">
                      {SERVICE_STAGE_LABELS[r.serviceStage]}
                      {r.whereStopped ? ` — ${r.whereStopped}` : ''}
                    </td>
                    <td className="py-3 pr-4 text-xs text-slate-700">
                      {r.nextResponsibleName || '-'}
                    </td>
                    <td className="py-3 font-mono text-xs text-slate-700">
                      {r.releaseNum || '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
