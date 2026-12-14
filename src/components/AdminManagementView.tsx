import React, { useEffect, useMemo, useState } from 'react';
import { Building2, MapPin, Plus, Save, Shield, Trash2, Users, Wrench } from 'lucide-react';
import { BaseItem, CompanyItem, MechanicItem, UserProfile, UserRole } from '../types/handover';
import {
  deleteBaseItem,
  fetchAllUsersForAdmin,
  saveBaseItem,
  saveCompanyItem,
  saveMechanicItem,
  seedDefaultCatalogsIfAdmin,
  updateOwnProfile,
  updateUserByAdmin,
} from '../services/firestoreService';

interface AdminManagementViewProps {
  currentUser: UserProfile;
  companies: CompanyItem[];
  mechanics: MechanicItem[];
  bases: BaseItem[];
  onCatalogUpdated: () => Promise<void>;
  onProfileUpdated: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export function AdminManagementView({
  currentUser,
  companies,
  mechanics,
  bases,
  onCatalogUpdated,
  onProfileUpdated,
  onNotify,
}: AdminManagementViewProps) {
  const isAdmin = currentUser.role === 'admin';
  const [subTab, setSubTab] = useState<'PERFIL' | 'USUARIOS' | 'EMPRESAS' | 'MECANICOS' | 'BASES'>(
    isAdmin ? 'USUARIOS' : 'PERFIL'
  );

  const activeBases = useMemo(() => bases.filter((b) => b.active), [bases]);

  // Own Profile state
  const [myName, setMyName] = useState(currentUser.displayName);
  const [myCodImp, setMyCodImp] = useState(currentUser.codImp);
  const [myBase, setMyBase] = useState(currentUser.base);
  const [savingProfile, setSavingProfile] = useState(false);

  // Admin Users state
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);

  // New Company form
  const [compName, setCompName] = useState('');
  const [compCode, setCompCode] = useState('');
  const [compRate, setCompRate] = useState('420');

  // New Mechanic form
  const [mecName, setMecName] = useState('');
  const [mecCodImp, setMecCodImp] = useState('');
  const [mecBase, setMecBase] = useState(() => activeBases[0]?.code || 'GRU');

  // New Base form
  const [baseCode, setBaseCode] = useState('');
  const [baseName, setBaseName] = useState('');
  const [baseError, setBaseError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAdmin) return;
    setLoadingUsers(true);
    fetchAllUsersForAdmin()
      .then(setUsers)
      .finally(() => setLoadingUsers(false));
  }, [isAdmin]);

  const handleSaveMyProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await updateOwnProfile(currentUser.uid, {
        displayName: myName,
        codImp: myCodImp,
        base: myBase,
      });
      await onProfileUpdated();
      onNotify('Seus dados operacionais foram atualizados.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleUserChange = async (
    target: UserProfile,
    updates: Partial<Pick<UserProfile, 'role' | 'active' | 'codImp' | 'base' | 'displayName'>>
  ) => {
    const merged = {
      displayName: updates.displayName ?? target.displayName,
      role: updates.role ?? target.role,
      active: updates.active ?? target.active,
      codImp: updates.codImp ?? target.codImp,
      base: updates.base ?? target.base,
    };
    await updateUserByAdmin(target.uid, merged);
    setUsers((prev) =>
      prev.map((u) => (u.uid === target.uid ? { ...u, ...merged } : u))
    );
    onNotify(`Permissões de ${target.displayName} atualizadas.`);
  };

  const handleSeedCatalogs = async () => {
    await seedDefaultCatalogsIfAdmin(currentUser.uid);
    await onCatalogUpdated();
    onNotify('Catálogo padrão (empresas, mecânicos e bases) sincronizado no banco de dados.');
  };

  const handleAddCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!compName.trim()) return;
    await saveCompanyItem(
      {
        name: compName,
        code: compCode || compName.slice(0, 3).toUpperCase(),
        active: true,
        hourlyRate: Number(compRate) || 0,
      },
      currentUser.uid
    );
    setCompName('');
    setCompCode('');
    await onCatalogUpdated();
    onNotify('Empresa adicionada ao catálogo.');
  };

  const handleUpdateCompanyRate = async (c: CompanyItem, newRate: number, active: boolean) => {
    await saveCompanyItem(
      { id: c.id, name: c.name, code: c.code, active, hourlyRate: newRate },
      currentUser.uid
    );
    await onCatalogUpdated();
    onNotify(`Empresa ${c.name} atualizada.`);
  };

  const handleAddMechanic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mecName.trim() || !mecCodImp.trim()) return;
    await saveMechanicItem(
      {
        name: mecName,
        codImp: mecCodImp,
        base: mecBase || 'GRU',
        active: true,
      },
      currentUser.uid
    );
    setMecName('');
    setMecCodImp('');
    await onCatalogUpdated();
    onNotify('Mecânico adicionado ao efetivo.');
  };

  const handleToggleMechanic = async (m: MechanicItem) => {
    await saveMechanicItem(
      { id: m.id, name: m.name, codImp: m.codImp, base: m.base, active: !m.active },
      currentUser.uid
    );
    await onCatalogUpdated();
    onNotify(`Status de ${m.name} atualizado.`);
  };

  const handleAddBase = async (e: React.FormEvent) => {
    e.preventDefault();
    setBaseError(null);
    const normalized = baseCode.trim().toUpperCase();
    if (normalized.length < 2) {
      setBaseError('Informe a sigla da base com pelo menos 2 caracteres (ex: GRU, REC).');
      return;
    }
    if (bases.some((b) => b.code.toUpperCase() === normalized)) {
      setBaseError(`A base ${normalized} já está cadastrada.`);
      return;
    }
    try {
      await saveBaseItem(
        { code: normalized, name: baseName.trim(), active: true },
        currentUser.uid
      );
      setBaseCode('');
      setBaseName('');
      await onCatalogUpdated();
      onNotify(`Base ${normalized} adicionada ao catálogo.`);
    } catch (err) {
      setBaseError(err instanceof Error ? err.message : 'Erro ao adicionar base.');
    }
  };

  const handleUpdateBase = async (
    b: BaseItem,
    updates: { code?: string; name?: string; active?: boolean }
  ): Promise<boolean> => {
    setBaseError(null);
    const nextCode = (updates.code ?? b.code).trim().toUpperCase();
    if (nextCode.length < 2) {
      setBaseError('A sigla da base deve ter pelo menos 2 caracteres.');
      return false;
    }
    if (
      nextCode !== b.code.toUpperCase() &&
      bases.some((other) => other.id !== b.id && other.code.toUpperCase() === nextCode)
    ) {
      setBaseError(`Já existe outra base com o código ${nextCode}.`);
      return false;
    }
    try {
      await saveBaseItem(
        {
          id: b.id,
          code: nextCode,
          name: updates.name !== undefined ? updates.name.trim() : b.name,
          active: updates.active !== undefined ? updates.active : b.active,
        },
        currentUser.uid
      );
      await onCatalogUpdated();
      onNotify(`Base ${nextCode} atualizada.`);
      return true;
    } catch (err) {
      setBaseError(err instanceof Error ? err.message : 'Erro ao atualizar base.');
      return false;
    }
  };

  const handleRemoveBase = async (b: BaseItem) => {
    setBaseError(null);
    if (bases.length <= 1) {
      setBaseError('É necessário manter pelo menos 1 base cadastrada no sistema.');
      return;
    }
    try {
      await deleteBaseItem(b.id);
      await onCatalogUpdated();
      onNotify(`Base ${b.code} removida do catálogo.`);
    } catch (err) {
      setBaseError(err instanceof Error ? err.message : 'Erro ao remover base.');
    }
  };

  return (
    <div className="space-y-6 pb-20 lg:pb-8">
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            {isAdmin ? 'Administração, Usuários e Catálogos' : 'Meu Perfil Operacional'}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {isAdmin
              ? 'Gerencie permissões de acesso (Mecânico / Aprovador / Admin), tarifas de faturamento e efetivo.'
              : 'Mantenha seu código IMP e base padrão atualizados.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl">
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => setSubTab('USUARIOS')}
                className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer ${
                  subTab === 'USUARIOS' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                <span>Usuários</span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab('EMPRESAS')}
                className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer ${
                  subTab === 'EMPRESAS' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                <Building2 className="w-3.5 h-3.5" />
                <span>Empresas ({companies.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab('MECANICOS')}
                className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer ${
                  subTab === 'MECANICOS' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                <Wrench className="w-3.5 h-3.5" />
                <span>Mecânicos ({mechanics.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab('BASES')}
                className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer ${
                  subTab === 'BASES' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>Bases ({bases.length})</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setSubTab('PERFIL')}
            className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer ${
              subTab === 'PERFIL' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <Shield className="w-3.5 h-3.5" />
            <span>Meu Perfil</span>
          </button>
        </div>
      </div>

      {/* Tab: Meu Perfil */}
      {subTab === 'PERFIL' && (
        <form
          onSubmit={handleSaveMyProfile}
          className="bg-white border border-slate-200 rounded-xl p-5 max-w-xl space-y-4"
        >
          <div className="text-xs text-slate-600">
            Nível de Acesso Atual:{' '}
            <strong className="text-slate-900 uppercase">{currentUser.role}</strong> · E-mail:{' '}
            <span className="font-mono">{currentUser.email || '-'}</span>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Nome de Exibição</label>
            <input
              type="text"
              value={myName}
              onChange={(e) => setMyName(e.target.value)}
              maxLength={100}
              required
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Seu Cód. IMP</label>
              <input
                type="text"
                value={myCodImp}
                onChange={(e) => setMyCodImp(e.target.value)}
                maxLength={10}
                placeholder="Ex: 184"
                className="w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Base Padrão</label>
              <select
                value={myBase}
                onChange={(e) => setMyBase(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-lg bg-white"
              >
                {myBase && !activeBases.some((b) => b.code === myBase) && (
                  <option value={myBase}>{myBase}</option>
                )}
                {activeBases.map((b) => (
                  <option key={b.id} value={b.code}>
                    {b.code}{b.name ? ` — ${b.name}` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <button
            type="submit"
            disabled={savingProfile}
            className="min-h-[44px] px-5 py-2 text-sm font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] rounded-xl flex items-center gap-2 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{savingProfile ? 'Salvando...' : 'Salvar Perfil'}</span>
          </button>
        </form>
      )}

      {/* Tab: Usuários (Admin only) */}
      {isAdmin && subTab === 'USUARIOS' && (
        <div className="space-y-4">
          {users.some((u) => !u.active) && (
            <section className="bg-amber-50/80 border border-amber-200 rounded-xl p-4 sm:p-5 space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-amber-950">
                  Solicitações Aguardando Liberação de Primeiro Acesso (
                  {users.filter((u) => !u.active).length})
                </h3>
                <p className="text-xs text-amber-900 mt-0.5">
                  Estes usuários entraram com Google, mas estão bloqueados até você aprovar e definir o perfil.
                </p>
              </div>
              <div className="space-y-2">
                {users
                  .filter((u) => !u.active)
                  .map((u) => (
                    <div
                      key={u.uid}
                      className="bg-white border border-amber-200 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                    >
                      <div className="text-xs">
                        <div className="font-semibold text-slate-900 text-sm">{u.displayName}</div>
                        <div className="font-mono text-slate-600 mt-0.5">{u.email || '-'}</div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={u.role}
                          onChange={(e) =>
                            handleUserChange(u, { role: e.target.value as UserRole })
                          }
                          className="min-h-[38px] px-2.5 py-1 text-xs font-medium border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="mecanico">Mecânico (Base / Edição)</option>
                          <option value="aprovador">Aprovador (Validação)</option>
                          <option value="admin">Administrador</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => handleUserChange(u, { active: true })}
                          className="min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
                        >
                          Aprovar Acesso
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            </section>
          )}

          <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Usuários Cadastrados no Sistema
                </h3>
                <p className="text-xs text-slate-500">
                  Novos logins Google entram bloqueados até aprovação. Promova supervisores para{' '}
                  <strong>Aprovador</strong> ou <strong>Admin</strong>.
                </p>
              </div>
              <button
                type="button"
                onClick={handleSeedCatalogs}
                className="self-start sm:self-auto min-h-[40px] px-3.5 py-2 text-xs font-semibold text-[#0F4C81] bg-sky-50 hover:bg-sky-100 rounded-lg cursor-pointer"
              >
                Sincronizar Catálogos Padrão no Banco
              </button>
            </div>

            {loadingUsers ? (
              <p className="text-xs text-slate-500 py-4">Carregando usuários...</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <th className="py-3 pr-4">Usuário</th>
                      <th className="py-3 pr-4">E-mail</th>
                      <th className="py-3 pr-4">Cód. IMP / Base</th>
                      <th className="py-3 pr-4">Perfil (RBAC)</th>
                      <th className="py-3 text-right">Acesso</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {users.map((u) => (
                      <tr key={u.uid}>
                        <td className="py-3 pr-4 font-medium text-slate-900">{u.displayName}</td>
                        <td className="py-3 pr-4 font-mono text-xs text-slate-600">
                          {u.email || '-'}
                        </td>
                        <td className="py-3 pr-4 font-mono text-xs text-slate-700">
                          <div className="flex items-center gap-2">
                            <span>IMP {u.codImp || '-'}</span>
                            <select
                              value={u.base || activeBases[0]?.code || 'GRU'}
                              onChange={(e) => handleUserChange(u, { base: e.target.value })}
                              aria-label={`Base de ${u.displayName}`}
                              className="min-h-[34px] px-2 py-1 text-xs font-mono border border-slate-300 rounded-md bg-white"
                            >
                              {u.base && !activeBases.some((b) => b.code === u.base) && (
                                <option value={u.base}>{u.base}</option>
                              )}
                              {activeBases.map((b) => (
                                <option key={b.id} value={b.code}>
                                  {b.code}
                                </option>
                              ))}
                            </select>
                          </div>
                        </td>
                        <td className="py-3 pr-4">
                          <select
                            value={u.role}
                            onChange={(e) =>
                              handleUserChange(u, { role: e.target.value as UserRole })
                            }
                            disabled={u.uid === currentUser.uid}
                            className="min-h-[38px] px-2.5 py-1 text-xs font-medium border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                          >
                            <option value="mecanico">Mecânico (Base / Edição)</option>
                            <option value="aprovador">Aprovador (Validação)</option>
                            <option value="admin">Administrador</option>
                          </select>
                        </td>
                        <td className="py-3 text-right">
                          <button
                            type="button"
                            disabled={u.uid === currentUser.uid}
                            onClick={() => handleUserChange(u, { active: !u.active })}
                            className={`min-h-[36px] px-3 py-1 text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-50 ${
                              u.active
                                ? 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                : 'bg-amber-100 text-amber-900 hover:bg-amber-200'
                            }`}
                          >
                            {u.active ? 'Ativo (Bloquear)' : 'Aguardando / Aprovar'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Tab: Empresas (Admin only) */}
      {isAdmin && subTab === 'EMPRESAS' && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddCompany}
            className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
          >
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Nova Empresa *</label>
              <input
                type="text"
                value={compName}
                onChange={(e) => setCompName(e.target.value)}
                placeholder="Ex: LATAM Cargo"
                required
                className="w-full min-h-[42px] px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Código IATA/ICAO</label>
              <input
                type="text"
                value={compCode}
                onChange={(e) => setCompCode(e.target.value.toUpperCase())}
                placeholder="Ex: LCO"
                maxLength={15}
                className="w-full min-h-[42px] px-3 py-1.5 text-sm font-mono uppercase border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Tarifa / HH (R$)</label>
              <input
                type="number"
                min={0}
                value={compRate}
                onChange={(e) => setCompRate(e.target.value)}
                className="w-full min-h-[42px] px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <button
              type="submit"
              className="min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Adicionar Empresa</span>
            </button>
          </form>

          <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 pr-4">Empresa</th>
                  <th className="py-3 pr-4">Código</th>
                  <th className="py-3 pr-4">Tarifa/HH (R$)</th>
                  <th className="py-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {companies.map((c) => (
                  <tr key={c.id}>
                    <td className="py-2.5 pr-4 font-medium text-slate-900">{c.name}</td>
                    <td className="py-2.5 pr-4 font-mono text-xs text-slate-600">{c.code}</td>
                    <td className="py-2.5 pr-4 font-mono text-xs">
                      <input
                        type="number"
                        defaultValue={c.hourlyRate}
                        onBlur={(e) => {
                          const val = Number(e.target.value);
                          if (!Number.isNaN(val) && val !== c.hourlyRate) {
                            void handleUpdateCompanyRate(c, val, c.active);
                          }
                        }}
                        className="w-28 min-h-[36px] px-2 py-1 border border-slate-200 rounded-md font-mono tabular-nums"
                      />
                    </td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => void handleUpdateCompanyRate(c, c.hourlyRate, !c.active)}
                        className={`min-h-[36px] px-3 py-1 text-xs font-semibold rounded-lg cursor-pointer ${
                          c.active ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {c.active ? 'Ativa' : 'Inativa'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}

      {/* Tab: Mecânicos (Admin only) */}
      {isAdmin && subTab === 'MECANICOS' && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddMechanic}
            className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
          >
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Nome do Mecânico *</label>
              <input
                type="text"
                value={mecName}
                onChange={(e) => setMecName(e.target.value)}
                placeholder="Nome completo"
                required
                className="w-full min-h-[42px] px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Cód. IMP *</label>
              <input
                type="text"
                value={mecCodImp}
                onChange={(e) => setMecCodImp(e.target.value)}
                placeholder="Ex: 204"
                required
                maxLength={10}
                className="w-full min-h-[42px] px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex gap-2">
              <select
                value={mecBase}
                onChange={(e) => setMecBase(e.target.value)}
                aria-label="Base do Mecânico"
                className="w-24 min-h-[42px] px-2 py-1.5 text-sm font-mono uppercase border border-slate-300 rounded-lg bg-white"
              >
                {mecBase && !activeBases.some((b) => b.code === mecBase) && (
                  <option value={mecBase}>{mecBase}</option>
                )}
                {activeBases.map((b) => (
                  <option key={b.id} value={b.code}>
                    {b.code}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="flex-1 min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Adicionar</span>
              </button>
            </div>
          </form>

          <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 pr-4">Cód. IMP</th>
                  <th className="py-3 pr-4">Nome do Técnico</th>
                  <th className="py-3 pr-4">Base</th>
                  <th className="py-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {mechanics.map((m) => (
                  <tr key={m.id}>
                    <td className="py-2.5 pr-4 font-mono text-xs font-semibold text-slate-900">
                      {m.codImp}
                    </td>
                    <td className="py-2.5 pr-4 font-medium text-slate-900">{m.name}</td>
                    <td className="py-2.5 pr-4 font-mono text-xs text-slate-600">{m.base}</td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => void handleToggleMechanic(m)}
                        className={`min-h-[36px] px-3 py-1 text-xs font-semibold rounded-lg cursor-pointer ${
                          m.active ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {m.active ? 'Ativo' : 'Inativo'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}

      {/* Tab: Bases (Admin only) */}
      {isAdmin && subTab === 'BASES' && (
        <div className="space-y-4">
          {baseError && (
            <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800">
              {baseError}
            </div>
          )}

          <form
            onSubmit={handleAddBase}
            className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
          >
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Sigla / Código da Base *
              </label>
              <input
                type="text"
                value={baseCode}
                onChange={(e) => setBaseCode(e.target.value.toUpperCase())}
                placeholder="Ex: REC, SSA, FOR"
                maxLength={20}
                required
                className="w-full min-h-[42px] px-3 py-1.5 text-sm font-mono uppercase border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Descrição / Cidade (opcional)
              </label>
              <input
                type="text"
                value={baseName}
                onChange={(e) => setBaseName(e.target.value)}
                placeholder="Ex: Recife (PE)"
                maxLength={80}
                className="w-full min-h-[42px] px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <button
              type="submit"
              className="min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Adicionar Base</span>
            </button>
          </form>

          <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 overflow-x-auto space-y-3">
            <div className="text-xs text-slate-500">
              Edite a sigla ou descrição diretamente na tabela (salva ao sair do campo), ative/inative ou remova bases que não utilizam mais.
            </div>
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 pr-4">Sigla / Código</th>
                  <th className="py-3 pr-4">Descrição / Cidade</th>
                  <th className="py-3 pr-4">Status</th>
                  <th className="py-3 text-right">Remover</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {bases.map((b) => (
                  <tr key={b.id}>
                    <td className="py-2.5 pr-4">
                      <input
                        key={`${b.id}_code_${b.code}`}
                        type="text"
                        defaultValue={b.code}
                        maxLength={20}
                        aria-label={`Código da base ${b.code}`}
                        onBlur={async (e) => {
                          const input = e.currentTarget;
                          const val = input.value.trim().toUpperCase();
                          if (val === b.code) return;
                          const ok = await handleUpdateBase(b, { code: val });
                          if (!ok) {
                            input.value = b.code;
                          }
                        }}
                        className="w-28 min-h-[38px] px-2.5 py-1 text-xs font-mono font-semibold uppercase border border-slate-200 rounded-md"
                      />
                    </td>
                    <td className="py-2.5 pr-4">
                      <input
                        key={`${b.id}_name_${b.name}`}
                        type="text"
                        defaultValue={b.name}
                        maxLength={80}
                        placeholder="Sem descrição"
                        aria-label={`Descrição da base ${b.code}`}
                        onBlur={(e) => {
                          const val = e.target.value.trim();
                          if (val !== b.name) {
                            void handleUpdateBase(b, { name: val });
                          }
                        }}
                        className="w-full min-w-[180px] min-h-[38px] px-2.5 py-1 text-xs border border-slate-200 rounded-md"
                      />
                    </td>
                    <td className="py-2.5 pr-4">
                      <button
                        type="button"
                        onClick={() => void handleUpdateBase(b, { active: !b.active })}
                        className={`min-h-[36px] px-3 py-1 text-xs font-semibold rounded-lg cursor-pointer ${
                          b.active ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {b.active ? 'Ativa' : 'Inativa'}
                      </button>
                    </td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => void handleRemoveBase(b)}
                        title={`Remover base ${b.code}`}
                        className="min-h-[36px] px-3 py-1 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remover</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}
    </div>
  );
}
