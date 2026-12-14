import React from 'react';
import { ClipboardCheck, ShieldCheck, Clock, FileSpreadsheet } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function LoginScreen() {
  const { signInWithGoogle, signingIn, authError } = useAuth();

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-4xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="lg:col-span-7 p-8 sm:p-10 flex flex-col justify-between bg-slate-900 text-white">
          <div className="space-y-6">
            <div className="text-sm font-semibold tracking-wide text-sky-300">
              IMPACTO MNT
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-balance leading-tight">
              Passagem de Serviço, Controle de Base e Apuração de Horas
            </h1>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
              Plataforma operacional compartilhada para registro de turnos em campo
              (celular, tablet ou notebook), rastreamento de pendências e geração de
              relatórios de produtividade e faturamento.
            </p>
          </div>

          <div className="mt-10 pt-8 border-t border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs text-slate-300">
            <div className="flex items-start gap-2.5">
              <ClipboardCheck className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
              <span>Continuidade em tempo real: onde o serviço parou e quem assume</span>
            </div>
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
              <span>Auditoria automática de duplicidades e divergências antes da aprovação</span>
            </div>
            <div className="flex items-start gap-2.5">
              <Clock className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
              <span>Cálculo de horas por mecânico (Cód. IMP) e Homem-Hora por empresa</span>
            </div>
            <div className="flex items-start gap-2.5">
              <FileSpreadsheet className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
              <span>Exportação gerencial estruturada em PDF e Excel (.xlsx)</span>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 p-8 sm:p-10 flex flex-col justify-center bg-white space-y-6">
          <div className="space-y-2">
            <h2 className="text-xl font-semibold text-slate-900">Acesso ao Sistema</h2>
            <p className="text-sm text-slate-600">
              Entre com sua conta Google corporativa para registrar passagens, consultar a
              base ou aprovar registros.
            </p>
          </div>

          {authError && (
            <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
              {authError}
            </div>
          )}

          <button
            type="button"
            onClick={signInWithGoogle}
            disabled={signingIn}
            className="w-full min-h-[48px] px-5 py-3 bg-[#0F4C81] hover:bg-[#0c3c66] disabled:opacity-60 disabled:cursor-wait text-white font-semibold text-sm rounded-xl transition-colors flex items-center justify-center gap-3 cursor-pointer"
          >
            <span>{signingIn ? 'Abrindo login Google...' : 'Entrar com Google'}</span>
          </button>

          <p className="text-xs text-slate-500 leading-relaxed">
            Novos usuários acessam inicialmente como Mecânico para lançamento e consulta
            na base. Perfis de Aprovador e Administrador são liberados pela gestão.
          </p>
        </div>
      </div>
    </div>
  );
}
