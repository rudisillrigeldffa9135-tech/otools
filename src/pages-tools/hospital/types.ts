export type AdmissionStatus = 'admitted' | 'discharged'

export type EntryType = 'io' | 'vital' | 'round' | 'talk' | 'nursing' | 'lab' | 'expense'

export type IoDirection = 'in' | 'out'

export type MedOrderType = 'long' | 'temp'

export type MedRoute = 'oral' | 'iv' | 'im' | 'sc' | 'external' | 'other'

export type ExpenseKind = 'deposit' | 'charge' | 'refund'

export interface HospitalAdmissionSecret {
  patientName: string
  hospital: string
  department: string
  bedNo: string
  doctor: string
  diagnosis: string
  notes: string
}

export interface HospitalAdmission extends HospitalAdmissionSecret {
  id: number
  status: AdmissionStatus
  admitDate: string
  dischargeDate: string
  surgeryDate: string
  sort: number
  createdAt: number
  updatedAt: number
}

export interface IoEntryPayload {
  direction: IoDirection
  category: string
  volumeMl: number
  note?: string
}

export interface VitalEntryPayload {
  tempC?: number | null
  sbp?: number | null
  dbp?: number | null
  hr?: number | null
  spo2?: number | null
  glucose?: number | null
  weightKg?: number | null
  painScore?: number | null
  note?: string
}

export interface RoundEntryPayload {
  doctor: string
  summary: string
  plan?: string
  todos?: string[]
}

export interface TalkEntryPayload {
  speaker: string
  topic: string
  keyPoints: string
  questions?: string[]
  signedDoc?: boolean
}

export interface NursingEntryPayload {
  category: string
  detail: string
  tubeDueDate?: string
}

export interface LabEntryPayload {
  itemName: string
  summary: string
  abnormalFlag?: boolean
  metricsText?: string
}

export interface ExpenseEntryPayload {
  kind: ExpenseKind
  amountCents: number
  category: string
  note?: string
}

export interface HospitalEntryPayloadMap {
  io: IoEntryPayload
  vital: VitalEntryPayload
  round: RoundEntryPayload
  talk: TalkEntryPayload
  nursing: NursingEntryPayload
  lab: LabEntryPayload
  expense: ExpenseEntryPayload
}

export interface HospitalEntry<T extends EntryType = EntryType> {
  id: number
  admissionId: number
  entryType: T
  recordedAt: number
  payload: HospitalEntryPayloadMap[T]
  createdAt: number
  updatedAt: number
}

export interface HospitalMedicationSecret {
  name: string
  dose: string
  route: MedRoute
  frequency: string
  purpose: string
  sideEffects: string
  notes: string
}

export interface HospitalMedication extends HospitalMedicationSecret {
  id: number
  admissionId: number
  orderType: MedOrderType
  active: boolean
  startDate: string
  endDate: string
  createdAt: number
  updatedAt: number
}

export interface HospitalMedLogSecret {
  note: string
  reaction?: string
}

export interface HospitalMedLog extends HospitalMedLogSecret {
  id: number
  admissionId: number
  medicationId: number
  takenAt: number
  createdAt: number
}

export interface HospitalOverview {
  admissions: HospitalAdmission[]
  activeAdmissionId: number | null
  entries: HospitalEntry[]
  medications: HospitalMedication[]
  medLogs: HospitalMedLog[]
}
