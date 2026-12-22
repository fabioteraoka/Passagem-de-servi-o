export type UserRole = 'mecanico' | 'aprovador' | 'admin';

export type TaskStatus = 'OK' | 'PEND' | 'N/A';

export type ServiceStage = 'EM_ANDAMENTO' | 'AGUARDANDO_PECA' | 'PAUSADO' | 'CONCLUIDO';

export type ApprovalStatus = 'PENDENTE' | 'APROVADO' | 'REJEITADO';

export type AuditAction = 'CRIADO' | 'EDITADO' | 'APROVADO' | 'REJEITADO';

export type BillableStatus = 'SIM' | 'NAO' | 'N/A';

export interface UserProfile {
  uid: string;
  displayName: string;
  role: UserRole;
  codImp: string;
  base: string;
  active: boolean;
  email?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PendingInvite {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  codImp: string;
  base: string;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CompanyItem {
  id: string;
  name: string;
  code: string;
  active: boolean;
  hourlyRate: number;
  createdByUid?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MechanicItem {
  id: string;
  name: string;
  codImp: string;
  base: string;
  active: boolean;
  createdByUid?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BaseItem {
  id: string;
  code: string;
  name: string;
  active: boolean;
  createdByUid?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface HandoverRecord {
  id: string;
  createdByUid: string;
  createdByName: string;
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
  billable?: BillableStatus;
  osReceived?: boolean;
  maskReceived?: boolean;
  pcpObs?: string;
  reportSummaryOverride?: string;
  durationMinutes: number;
  overtimeMinutes: number;
  totalManHoursMinutes: number;
  generatedText: string;
  approvalStatus: ApprovalStatus;
  approvedByUid: string;
  approvedByName: string;
  approvalNote: string;
  approvedAtIso: string;
  auditFlagsCount: number;
  auditSummary: string;
  origemRegistro?: string;
  packageId?: string;
  idempotencyKey?: string;
  originalText?: string;
  importUncertainties?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type QualiArchiveItemClassification = 'NOVO' | 'DUPLICADO' | 'INCERTO' | 'ERRO';

export interface QualiArchiveImportReceiptEntry {
  index: number;
  idempotencyKey: string;
  matricula: string;
  data: string;
  workOrder: string;
  classification: QualiArchiveItemClassification;
  hadUncertainties?: boolean;
  uncertainties?: string[];
  outcome: 'CRIADO' | 'IGNORADO_DUPLICADO' | 'IGNORADO_ERRO' | 'FALHA_GRAVACAO';
  handoverId?: string;
  detail: string;
}

export interface QualiArchiveImportReceipt {
  packageId: string;
  schema: string;
  importedAtIso: string;
  actorName: string;
  actorEmail?: string;
  totalInPackage: number;
  createdCount: number;
  createdWithUncertaintiesCount: number;
  duplicateCount: number;
  errorCount: number;
  failedCount: number;
  entries: QualiArchiveImportReceiptEntry[];
}

export interface QualiArchiveRollbackPreview {
  packageId: string;
  importedAtIso: string;
  importedAtLabel: string;
  pendingCount: number;
  preservedNonPendingCount: number;
  totalInPackage: number;
}

export interface QualiArchiveRollbackReceipt {
  packageId: string;
  importedAtLabel: string;
  deletedAtIso: string;
  actorName: string;
  actorEmail?: string;
  deletedCount: number;
  preservedNonPendingCount: number;
  deletedIds: string[];
}

export type QualiArchivePackageSyncStatus =
  | 'IMPORTADO'
  | 'DUPLICADO_PACOTE'
  | 'BASELINE_IGNORADO'
  | 'ERRO';

export interface QualiArchiveDrivePackageRecord {
  id: string;
  driveFileId: string;
  fileName: string;
  driveModifiedTime: string;
  packageId: string;
  formatOrSchema: string;
  generatedAt?: string;
  source?: string;
  recordCount: number;
  status: QualiArchivePackageSyncStatus;
  newCount: number;
  uncertainCount: number;
  duplicateCount: number;
  errorCount: number;
  failedCount: number;
  processedAtIso: string;
  actorName: string;
  errorSummary?: string;
  errors?: string[];
  isBaseline?: boolean;
  receiptText?: string;
}

export interface QualiArchiveSyncState {
  lastReadAtIso: string;
  lastScanStatus: 'OK' | 'ERRO' | 'NAO_CONFIGURADO' | 'NUNCA';
  lastError: string;
  baselineInitialized: boolean;
  baselineConfirmedCumulative: boolean;
  baselinePackageId: string;
  processedFileIds: string[];
  totalPackagesImported: number;
  totalPackagesDuplicated: number;
  totalPackagesErrors: number;
  totalNewRecords: number;
  totalDuplicateRecords: number;
  totalErrorRecords: number;
  updatedAtIso: string;
  updatedByName: string;
}

export interface QualiArchiveDriveFileSummary {
  fileId: string;
  name: string;
  modifiedTime: string;
  createdTime?: string;
  size?: number;
}

export interface QualiArchiveDrivePackagePayload extends QualiArchiveDriveFileSummary {
  rawJson: string;
  readError?: string;
}

export interface QualiArchiveCumulativeAnalysis {
  isCumulativeConfirmed: boolean;
  newestFileId: string;
  newestPackageId: string;
  baselineFileIds: string[];
  details: string[];
}

export interface QualiArchiveSyncRunSummary {
  executedAtIso: string;
  driveFilesFound: number;
  baselineInitializedNow: boolean;
  baselineConfirmedCumulative: boolean;
  baselineSkippedCount: number;
  packagesImported: number;
  packagesDuplicated: number;
  packagesErrored: number;
  recordsCreated: number;
  recordsCreatedWithUncertainties: number;
  recordsDuplicated: number;
  recordsErrored: number;
  recordsFailed: number;
  messages: string[];
  packageResults: QualiArchiveDrivePackageRecord[];
}


export interface PublicHandoverSummary {
  id: string;
  handoverId: string;
  createdByUid: string;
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
  teamNames: string[];
  teamCodes: string[];
  generatedText: string;
  approvalStatus: ApprovalStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuditLog {
  id: string;
  handoverId: string;
  actorUid: string;
  actorName: string;
  action: AuditAction;
  note: string;
  createdAt?: unknown;
}

export interface AuditIssue {
  id: string;
  severity: 'CRITICA' | 'ALERTA';
  category: 'DUPLICIDADE' | 'CONFLITO_HORARIO' | 'DIVERGENCIA';
  title: string;
  description: string;
  relatedHandoverId?: string;
}

export type TimeSheetAdjustmentKind = 'SHEET_META' | 'ROW_EDIT' | 'MANUAL_ROW' | 'HIDDEN_ROW';

export interface TimeSheetAdjustment {
  id: string;
  monthFilter: string;
  mechanicKey: string;
  rowId: string;
  kind: TimeSheetAdjustmentKind;
  isoDate: string;
  prefix: string;
  workOrder: string;
  empresa: string;
  base: string;
  startTime: string;
  endTime: string;
  isTransit: boolean;
  overtimeMinutes: number;
  regularMinutes: number;
  tasks: string;
  remarks: string;
  attendanceOverride: number;
  employeeCodeOverride: string;
  mechanicNameOverride: string;
  createdByUid?: string;
  updatedByUid?: string;
  updatedByName?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export const FIELD_LIMITS = {
  baseMax: 20,
  empresaMax: 80,
  matriculaMax: 20,
  matriculaPattern: /^[A-Z0-9-]+$/,
  datePattern: /^\d{4}-\d{2}-\d{2}$/,
  timePattern: /^\d{2}:\d{2}$/,
  vooMax: 20,
  tipoAcMax: 30,
  iataMax: 10,
  posicaoMax: 20,
  combustivelMax: 500000,
  tipoCheckMax: 50,
  woMax: 30,
  woObsMax: 250,
  releaseMax: 40,
  referenciasMax: 500,
  materialMax: 300,
  outrosMax: 1500,
  pendenciasMax: 1500,
  whereStoppedMax: 500,
  personNameMax: 100,
  codImpMax: 10,
  additionalServicesMax: 300,
  arrDepInfoMax: 30,
  pcpObsMax: 500,
  reportSummaryMax: 1500,
  generatedTextMax: 6000,
  approvalNoteMax: 500,
  auditSummaryMax: 600,
  origemRegistroMax: 30,
  packageIdMax: 128,
  idempotencyKeyMax: 200,
  originalTextMax: 10000,
  tsWorkOrderMax: 40,
  tsTasksMax: 100,
  tsRemarksMax: 300,
  tsEmployeeCodeMax: 20,
} as const;
