import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ClipboardPaste,
  Eraser,
} from 'lucide-react';
import { BaseItem, CompanyItem, MechanicItem } from '../types/handover';
import { HandoverDraft } from '../utils/handoverLogic';
import { ParsedHandoverResult, parseHandoverFromText } from '../utils/handoverTextParser';

interface ImportHandoverViewProps {
  bases: BaseItem[];
  companies: CompanyItem[];
  mechanics: MechanicItem[];
  onApplyToForm: (patch: Partial<HandoverDraft>, summaryMessage: string) => void;
}

export function ImportHandoverView({
  bases,
  companies,
  mechanics,
  onApplyToForm,
}: ImportHandoverViewProps) {
  const activeMechanics = useMemo(() => mechanics.filter((m) => m.active), [mechanics]);

  const [rawImportText, setRawImportText] = useState('');
  const [parsedResult, setParsedResult] = useState<ParsedHandoverResult | null>(null);
  const [resolvedMechanics, setResolvedMechanics] = useState<Record<string, MechanicItem>>({});

  const unresolvedMechanicMatches = useMemo(() => {
    if (!parsedResult) return [];
    return parsedResult.mechanicMatches.filter(
      (m) => m.status !== 'MATCHED' && !resolvedMechanics[m.id]
    );
  }, [parsedResult, resolvedMechanics]);

  const handleAnalyzeImportText = () => {
    if (!rawImportText.trim()) return;
    const result = parseHandoverFromText(rawImportText, {
      bases,
      companies,
      mechanics,
    });
    setParsedResult(result);
    setResolvedMechanics({});
  };

  const handleResolveMechanic = (matchId: string, mechanic: MechanicItem) => {
    setResolvedMechanics((prev) => ({ ...prev, [matchId]: mechanic }));
  };

  const handleClearImport = () => {
    setRawImportText('');
    setParsedResult(null);
    setResolvedMechanics({});
  };

  const handleApplyAndOpenForm = () => {
    if (!parsedResult) return;

    const finalNames: string[] = [];
    const finalCodes: string[] = [];
    const finalOvertimeMinutes: number[] = [];
    const seenNames = new Set<string>();

    parsedResult.mechanicMatches.forEach((m) => {
      const chosen = m.status === 'MATCHED' ? m.matchedMechanic : resolvedMechanics[m.id];
      if (chosen && !seenNames.has(chosen.name)) {
        seenNames.add(chosen.name);
        finalNames.push(chosen.name);
        finalCodes.push(chosen.codImp);
        finalOvertimeMinutes.push(
          m.overtimeHHMM
            ? m.overtimeHHMM
                .split(':')
                .reduce((acc, part, idx) => acc + (idx === 0 ? Number(part) * 60 : Number(part)), 0)
            : 0
        );
      }
    });

    const totalOt = finalOvertimeMinutes.reduce((acc, v) => acc + v, 0);
    const totalOtClamped = Math.min(5999, totalOt);
    const totalOtHHMM = `${String(Math.floor(totalOtClamped / 60)).padStart(2, '0')}:${String(
      totalOtClamped % 60
    ).padStart(2, '0')}`;

    const patch: Partial<HandoverDraft> = {
      ...parsedResult.draftPatch,
      ...(finalNames.length > 0
        ? {
            teamNames: finalNames,
            teamCodes: finalCodes,
            teamOvertimeMinutes: finalOvertimeMinutes,
            ...(totalOt > 0 ? { horaExtra: totalOtHHMM } : {}),
          }
        : {}),
    };

    const pendingCount = unresolvedMechanicMatches.length + parsedResult.missingFields.length;
    const summaryMessage =
      pendingCount > 0
        ? `Dados importados do texto aplicados! Ainda há ${pendingCount} item(ns) para revisar manualmente abaixo antes de registrar.`
        : 'Todos os campos extraídos do texto foram aplicados! Confira e clique em Registrar Passagem de Serviço.';

    onApplyToForm(patch, summaryMessage);
  };

  return (
    <div className="space-y-6 pb-24 lg:pb-10 max-w-5xl">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-start gap-3.5">
        <div className="p-2.5 rounded-xl bg-sky-50 text-[#0F4C81] shrink-0">
          <ClipboardPaste className="w-5 h-5" />
        </div>
        <div>
          <h1 className="text-lg font-semibold text-slate-900">
            Importar Texto da Passagem (Área Autorizada)
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-1">
            Cole aqui o resumo operacional recebido por WhatsApp ou OS. O analisador extrai voo, matrícula, horários, WOs, óleos, equipe e aponta qualquer divergência antes de preencher o formulário.
          </p>
        </div>
      </div>

      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-slate-800">
            Texto bruto do atendimento / resumo diário
          </label>
          <textarea
            rows={10}
            value={rawImportText}
            onChange={(e) => {
              setRawImportText(e.target.value);
              if (parsedResult) {
                setParsedResult(null);
                setResolvedMechanics({});
              }
            }}
            placeholder={`Exemplo:\nEUROATLANTIC/IMPACTO AVIATION\nOS: VCP 9276/26\nDATA..... 13/12/2026\nMATRÍCULA CS-TSW\nA/C...................: B777\nVOO............:AD8752\nORIG/DEST... LIS/VCP\nCOMB KG....:78700\nPOSIÇÃO......: A02\nPOUSO.. : 15:38\nDECOLOU...: 23:33\nCHECK........T1\nREPORT: APU BLEED AIR\nACTION: RESET FIM PROC PASSED\nTEC: KESLEY ATENDIMENTO + HE03 (15:00 as 23:50)\nOLEO : ENG1 05 ENG2 04`}
            className="w-full p-3.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl text-slate-800 leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleAnalyzeImportText}
              disabled={!rawImportText.trim()}
              className="min-h-[44px] px-5 py-2 text-xs sm:text-sm font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] disabled:opacity-50 rounded-xl transition-colors flex items-center gap-2 cursor-pointer"
            >
              <ClipboardPaste className="w-4 h-4" />
              <span>Analisar Texto</span>
            </button>

            {rawImportText && (
              <button
                type="button"
                onClick={handleClearImport}
                className="min-h-[44px] px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <Eraser className="w-4 h-4" />
                <span>Limpar Texto</span>
              </button>
            )}
          </div>

          {parsedResult && (
            <button
              type="button"
              onClick={handleApplyAndOpenForm}
              className="min-h-[46px] px-5 py-2.5 text-xs sm:text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl transition-colors flex items-center gap-2 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              <span>Aplicar e Abrir Formulário</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
        </div>

        {parsedResult && (
          <div className="space-y-5 pt-4 border-t border-slate-100">
            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-slate-800">
                Campos Extraídos ({parsedResult.extractedSummary.length})
              </div>
              {parsedResult.extractedSummary.length > 0 ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                  {parsedResult.extractedSummary.map((item) => (
                    <div
                      key={item.label}
                      className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                    >
                      <div className="text-[11px] text-slate-500">{item.label}</div>
                      <div className="font-semibold text-slate-900 truncate font-mono">
                        {item.value}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
                  Nenhum campo estruturado foi reconhecido. Verifique o formato do texto colado.
                </div>
              )}
            </div>

            {parsedResult.mechanicMatches.some((m) => m.status !== 'MATCHED') && (
              <div className="space-y-2.5">
                <div className="text-xs font-semibold text-amber-900">
                  Confirmação Necessária na Equipe (evita lançamento no mecânico errado)
                </div>
                {parsedResult.mechanicMatches
                  .filter((m) => m.status !== 'MATCHED')
                  .map((m) => {
                    const chosen = resolvedMechanics[m.id];
                    return (
                      <div
                        key={m.id}
                        className={`p-3.5 rounded-xl border space-y-2.5 ${
                          chosen
                            ? 'bg-emerald-50/60 border-emerald-200'
                            : 'bg-amber-50/70 border-amber-200'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div>
                            <span className="font-semibold text-slate-900">
                              Linha: &quot;{m.rawLine}&quot;
                            </span>
                            {chosen ? (
                              <span className="ml-2 text-emerald-800 font-semibold">
                                → Selecionado: {chosen.name} (IMP {chosen.codImp})
                              </span>
                            ) : (
                              <span className="ml-2 text-amber-800">
                                {m.status === 'AMBIGUOUS'
                                  ? `(${m.candidates.length} opções encontradas para "${m.rawName}")`
                                  : '(não encontrado automaticamente)'}
                              </span>
                            )}
                          </div>
                        </div>

                        {m.candidates.length > 0 ? (
                          <div className="flex flex-wrap gap-2">
                            {m.candidates.map((cand) => {
                              const active = chosen?.id === cand.id;
                              return (
                                <button
                                  key={cand.id}
                                  type="button"
                                  onClick={() => handleResolveMechanic(m.id, cand)}
                                  className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                                    active
                                      ? 'bg-emerald-700 text-white border-emerald-700'
                                      : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100'
                                  }`}
                                >
                                  {cand.name} (IMP {cand.codImp})
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <select
                            value={chosen?.id || ''}
                            onChange={(e) => {
                              const found = activeMechanics.find(
                                (item) => item.id === e.target.value
                              );
                              if (found) handleResolveMechanic(m.id, found);
                            }}
                            className="w-full sm:w-80 min-h-[40px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                          >
                            <option value="">Escolha o técnico correspondente...</option>
                            {activeMechanics.map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.name} (IMP {item.codImp})
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    );
                  })}
              </div>
            )}

            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-800">
                Análise de Consistência e Alertas
              </div>
              <div className="space-y-1.5">
                {parsedResult.analysisItems.map((item) => {
                  const resolvedOk =
                    item.id.endsWith('-ambiguous') || item.id.endsWith('-notfound')
                      ? Boolean(
                          resolvedMechanics[
                            item.id.replace(/-(ambiguous|notfound)$/, '')
                          ]
                        )
                      : false;

                  const effSeverity = resolvedOk ? 'OK' : item.severity;
                  const boxClass =
                    effSeverity === 'OK'
                      ? 'bg-emerald-50/60 border-emerald-200 text-emerald-900'
                      : effSeverity === 'PENDENTE'
                      ? 'bg-red-50/70 border-red-200 text-red-900'
                      : 'bg-amber-50/70 border-amber-200 text-amber-900';

                  return (
                    <div
                      key={item.id}
                      className={`p-2.5 rounded-lg border text-xs flex items-start gap-2 ${boxClass}`}
                    >
                      {effSeverity === 'OK' ? (
                        <Check className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="font-semibold">
                          {resolvedOk ? `Resolvido: ${item.title}` : item.title}
                        </div>
                        <div className="opacity-85">{item.detail}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
