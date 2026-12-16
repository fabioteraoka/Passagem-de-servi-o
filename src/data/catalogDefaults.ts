import { BaseItem, CompanyItem, MechanicItem, ServiceStage, TaskStatus } from '../types/handover';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'fteraoka.impacto@gmail.com';

export const DEFAULT_BASES = ['GRU', 'VCP', 'GIG', 'CNF', 'CWB', 'POA', 'BSB', 'MAO'];

export const DEFAULT_BASE_ITEMS: Omit<BaseItem, 'createdByUid' | 'createdAt' | 'updatedAt'>[] = [
  { id: 'base_GRU', code: 'GRU', name: 'Guarulhos (SP)', active: true },
  { id: 'base_VCP', code: 'VCP', name: 'Viracopos (Campinas)', active: true },
  { id: 'base_GIG', code: 'GIG', name: 'Galeão (RJ)', active: true },
  { id: 'base_CNF', code: 'CNF', name: 'Confins (BH)', active: true },
  { id: 'base_CWB', code: 'CWB', name: 'Curitiba', active: true },
  { id: 'base_POA', code: 'POA', name: 'Porto Alegre', active: true },
  { id: 'base_BSB', code: 'BSB', name: 'Brasília', active: true },
  { id: 'base_MAO', code: 'MAO', name: 'Manaus', active: true },
];

export const DEFAULT_CHECK_TYPES = [
  'Transit Check',
  'T1',
  'Daily Check',
  'Weekly Check',
  'A-Check',
  'Pino e Fone',
  'DDT (Dedetização)',
  'Limpeza Carpete / Interna',
  'Lift c/ Operador',
  'Non-Routine / Defect',
  'Troubleshooting',
  'Despreservação / Preservação',
  'AOG Support',
  'Outros',
];

export const DEFAULT_COMPANIES: Omit<CompanyItem, 'createdByUid' | 'createdAt' | 'updatedAt'>[] = [
  { id: 'comp_euroatlantic', name: 'EuroAtlantic', code: 'MMZ', active: true, hourlyRate: 0 },
  { id: 'comp_atlas_air', name: 'Atlas Air Inc', code: 'GTI', active: true, hourlyRate: 0 },
  { id: 'comp_modern', name: 'Modern Transporte', code: 'MWM', active: true, hourlyRate: 0 },
  { id: 'comp_kalitta', name: 'Kalitta Air', code: 'CKS', active: true, hourlyRate: 0 },
  { id: 'comp_american', name: 'American Airlines', code: 'AAL', active: true, hourlyRate: 0 },
  { id: 'comp_azul', name: 'Azul Linhas Aéreas', code: 'AZU', active: true, hourlyRate: 0 },
  { id: 'comp_wfs_orbital', name: 'WFS Orbital', code: 'WFS', active: true, hourlyRate: 0 },
  { id: 'comp_delta', name: 'Delta Air Lines Inc', code: 'DAL', active: true, hourlyRate: 0 },
  { id: 'comp_cma_cgm', name: 'CMA CGM Air Cargo', code: 'CMA', active: true, hourlyRate: 0 },
  { id: 'comp_united', name: 'United Airlines', code: 'UAL', active: true, hourlyRate: 0 },
  { id: 'comp_aeromexico', name: 'Aeromexico', code: 'AMX', active: true, hourlyRate: 0 },
  { id: 'comp_avion_express', name: 'Avion Express', code: 'NVD', active: true, hourlyRate: 0 },
  { id: 'comp_korean_air', name: 'Korean Air Lines', code: 'KAL', active: true, hourlyRate: 0 },
];

export const DEFAULT_MECHANICS: Omit<MechanicItem, 'createdByUid' | 'createdAt' | 'updatedAt'>[] = [
  { id: 'mec_154', name: 'Alex Carlos Larrosa', codImp: '154', base: 'GRU', active: true },
  { id: 'mec_189', name: 'Alvaro da Silva Amorim', codImp: '189', base: 'GRU', active: true },
  { id: 'mec_159', name: 'Arthur Silveira Garcez', codImp: '159', base: 'GRU', active: true },
  { id: 'mec_183', name: 'Cássio Petrella da Silva', codImp: '183', base: 'GRU', active: true },
  { id: 'mec_194', name: 'Claudio Jair da Silva', codImp: '194', base: 'GRU', active: true },
  { id: 'mec_153', name: 'Cleber di Giovanni', codImp: '153', base: 'GRU', active: true },
  { id: 'mec_161', name: 'Diego Cezar Maciel Duarte', codImp: '161', base: 'GRU', active: true },
  { id: 'mec_181', name: 'Edson de Jesus Almeida', codImp: '181', base: 'GRU', active: true },
  { id: 'mec_185', name: 'Enildo Junior Bernardes', codImp: '185', base: 'GRU', active: true },
  { id: 'mec_201', name: 'Fabio dos Santos Nascimento', codImp: '201', base: 'GRU', active: true },
  { id: 'mec_190', name: 'Franco Alcides Americo Pusceddu', codImp: '190', base: 'GRU', active: true },
  { id: 'mec_193', name: 'Jailson Francisco da Silva', codImp: '193', base: 'GRU', active: true },
  { id: 'mec_180', name: 'João Soares Filho', codImp: '180', base: 'GRU', active: true },
  { id: 'mec_160', name: 'Jorge Assunção da Rosa', codImp: '160', base: 'GRU', active: true },
  { id: 'mec_186', name: 'Jorge Lira da Silveira', codImp: '186', base: 'GRU', active: true },
  { id: 'mec_152', name: 'Jorge Machado dos Santos', codImp: '152', base: 'GRU', active: true },
  { id: 'mec_182', name: 'Kesley de Souza Barbosa', codImp: '182', base: 'GRU', active: true },
  { id: 'mec_200', name: 'Lucas Lima dos Santos', codImp: '200', base: 'GRU', active: true },
  { id: 'mec_137', name: 'Marcelo Blanch Nascimento', codImp: '137', base: 'GRU', active: true },
  { id: 'mec_156', name: 'Marcondes Vitor Sobral', codImp: '156', base: 'GRU', active: true },
  { id: 'mec_132', name: 'Nemercio Winter Alves da Silva', codImp: '132', base: 'GRU', active: true },
  { id: 'mec_48', name: 'Nestor Henrique de Carvalho Aguiar', codImp: '48', base: 'GRU', active: true },
  { id: 'mec_203', name: 'Nilton Fantinelli Junior', codImp: '203', base: 'GRU', active: true },
  { id: 'mec_199', name: 'Pablo Mendes Silva', codImp: '199', base: 'GRU', active: true },
  { id: 'mec_187', name: 'Rafael Peter de Padua Gimenes', codImp: '187', base: 'GRU', active: true },
  { id: 'mec_184', name: 'Tiago Oliveira Santos', codImp: '184', base: 'GRU', active: true },
  { id: 'mec_188', name: 'Verlan Rodrigo Barbosa Martins', codImp: '188', base: 'GRU', active: true },
  { id: 'mec_195', name: 'Emir de Oliveira Pires', codImp: '195', base: 'GRU', active: true },
  { id: 'mec_198', name: 'Paulo Mota de Araujo', codImp: '198', base: 'GRU', active: true },
  { id: 'mec_202', name: 'Adenilson Fernandes Cesar', codImp: '202', base: 'GRU', active: true },
  { id: 'mec_196', name: 'Ezequiel Martins de Moura', codImp: '196', base: 'GRU', active: true },
  { id: 'mec_197', name: 'Luiz Marcelo Coelho Pessoa', codImp: '197', base: 'GRU', active: true },
];

export interface CheckTaskConfig {
  key:
    | 'taskParabrisas'
    | 'taskCalibragemRodas'
    | 'taskOleoIdg'
    | 'taskOleoMotores'
    | 'taskOleoHidraulico'
    | 'taskOleoApu'
    | 'taskOxigenio'
    | 'taskDespreservacao';
  label: string;
  okPhrase: string;
}

export const CHECK_TASKS: CheckTaskConfig[] = [
  {
    key: 'taskParabrisas',
    label: 'Parabrisas',
    okPhrase: 'FEITO LIMPEZA EXTERNA DOS PARABRISAS OK',
  },
  {
    key: 'taskCalibragemRodas',
    label: 'Calibragem rodas',
    okPhrase: "FEITO CALIBRAGEM DAS RODAS DO MLG'S E NLG OK",
  },
  {
    key: 'taskOleoIdg',
    label: 'Óleo IDG',
    okPhrase: "VERIFICADO NÍVEL DO ÓLEO DAS IDG'S OK",
  },
  {
    key: 'taskOleoMotores',
    label: 'Óleo motores',
    okPhrase: 'VERIFICADO NÍVEL DO ÓLEO DOS MOTORES #01 E #02 OK',
  },
  {
    key: 'taskOleoHidraulico',
    label: 'Óleo hidráulico',
    okPhrase: 'VERIFICADO NÍVEL DO ÓLEO DO SISTEMA HIDRÁULICO OK',
  },
  {
    key: 'taskOleoApu',
    label: 'Óleo APU',
    okPhrase: 'VERIFICADO NÍVEL DO ÓLEO DO APU OK',
  },
  {
    key: 'taskOxigenio',
    label: 'Oxigênio (pressão)',
    okPhrase: 'VERIFICADO PRESSÃO DA GARRAFA DE OXIGÊNIO OK',
  },
  {
    key: 'taskDespreservacao',
    label: 'Despreservação',
    okPhrase: 'CUMPRIDO TASKCARD DE DESPRESERVAÇÃO DA AERONAVE DEVIDO ASSUMIR VOO',
  },
];

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  OK: 'OK · Feito',
  PEND: 'PEND · Pendente',
  'N/A': 'N/A · Não se aplica',
};

export const SERVICE_STAGE_LABELS: Record<ServiceStage, string> = {
  EM_ANDAMENTO: 'Em Andamento',
  AGUARDANDO_PECA: 'Aguardando Peça / Material',
  PAUSADO: 'Pausado p/ Próximo Turno',
  CONCLUIDO: 'Concluído / Liberado',
};
