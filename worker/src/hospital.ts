import type {
  AdmissionStatus,
  EntryType,
  HospitalAdmission,
  HospitalAdmissionSecret,
  HospitalEntry,
  HospitalEntryPayloadMap,
  HospitalMedication,
  HospitalMedicationSecret,
  HospitalMedLog,
  HospitalMedLogSecret,
  MedOrderType,
} from '../../src/pages-tools/hospital/types'
import type { Env } from './lib'
import { isValidYmd, todayYmd } from '../../src/pages-tools/hospital/calc'
import { requireUser } from './auth'
import { decryptJson, encryptJson } from './crypto'
import { ApiError, now, readJson, str } from './lib'

interface AdmissionRow {
  id: number
  user_id: number
  status: AdmissionStatus
  admit_date: string
  discharge_date: string
  surgery_date: string
  sort: number
  data: string
  created_at: number
  updated_at: number
}

interface EntryRow {
  id: number
  user_id: number
  admission_id: number
  entry_type: EntryType
  recorded_at: number
  data: string
  created_at: number
  updated_at: number
}

interface MedRow {
  id: number
  user_id: number
  admission_id: number
  order_type: MedOrderType
  active: number
  start_date: string
  end_date: string
  data: string
  created_at: number
  updated_at: number
}

interface MedLogRow {
  id: number
  user_id: number
  admission_id: number
  medication_id: number
  taken_at: number
  data: string
  created_at: number
}

const VALID_STATUSES: AdmissionStatus[] = ['admitted', 'discharged']
const VALID_ENTRY_TYPES: EntryType[] = ['io', 'vital', 'round', 'talk', 'nursing', 'lab', 'expense']
const VALID_ORDER_TYPES: MedOrderType[] = ['long', 'temp']

async function decryptRow<T>(env: Env, userId: number, cipher: string): Promise<T> {
  try {
    return await decryptJson<T>(env.VAULT_KEY, userId, cipher)
  }
  catch {
    throw new ApiError(500, '住院记录解密失败，VAULT_KEY 可能被更换过')
  }
}

async function decodeAdmission(env: Env, row: AdmissionRow): Promise<HospitalAdmission> {
  const secret = await decryptRow<HospitalAdmissionSecret>(env, row.user_id, row.data)
  return {
    id: row.id,
    status: row.status,
    admitDate: row.admit_date,
    dischargeDate: row.discharge_date,
    surgeryDate: row.surgery_date,
    sort: row.sort,
    patientName: secret.patientName || '',
    hospital: secret.hospital || '',
    department: secret.department || '',
    bedNo: secret.bedNo || '',
    doctor: secret.doctor || '',
    diagnosis: secret.diagnosis || '',
    notes: secret.notes || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

async function decodeEntry(env: Env, row: EntryRow): Promise<HospitalEntry> {
  const payload = await decryptRow<HospitalEntryPayloadMap[EntryType]>(env, row.user_id, row.data)
  return {
    id: row.id,
    admissionId: row.admission_id,
    entryType: row.entry_type,
    recordedAt: row.recorded_at,
    payload,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

async function decodeMed(env: Env, row: MedRow): Promise<HospitalMedication> {
  const secret = await decryptRow<HospitalMedicationSecret>(env, row.user_id, row.data)
  return {
    id: row.id,
    admissionId: row.admission_id,
    orderType: row.order_type,
    active: row.active === 1,
    startDate: row.start_date,
    endDate: row.end_date,
    name: secret.name || '',
    dose: secret.dose || '',
    route: secret.route || 'oral',
    frequency: secret.frequency || '',
    purpose: secret.purpose || '',
    sideEffects: secret.sideEffects || '',
    notes: secret.notes || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

async function decodeMedLog(env: Env, row: MedLogRow): Promise<HospitalMedLog> {
  const secret = await decryptRow<HospitalMedLogSecret>(env, row.user_id, row.data)
  return {
    id: row.id,
    admissionId: row.admission_id,
    medicationId: row.medication_id,
    takenAt: row.taken_at,
    note: secret.note || '',
    reaction: secret.reaction,
    createdAt: row.created_at,
  }
}

function checkYmd(value: unknown, label: string, required = false): string {
  const s = str(value, label, { required, max: 10 })
  if (s && !isValidYmd(s))
    throw new ApiError(400, `${label}格式需为 YYYY-MM-DD`)
  return s
}

async function ensureAdmissionOwned(env: Env, userId: number, admissionId: number): Promise<AdmissionRow> {
  const row = await env.DB.prepare('SELECT * FROM hospital_admissions WHERE id = ? AND user_id = ?')
    .bind(admissionId, userId)
    .first<AdmissionRow>()
  if (!row)
    throw new ApiError(404, '住院周期不存在')
  return row
}

export async function overview(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const url = new URL(req.url)
  const reqAdmId = Number(url.searchParams.get('admissionId') || 0)

  const admRes = await env.DB.prepare(
    'SELECT * FROM hospital_admissions WHERE user_id = ? ORDER BY CASE WHEN status = \'admitted\' THEN 0 ELSE 1 END, admit_date DESC, id DESC',
  ).bind(user.id).all<AdmissionRow>()

  const admissions = await Promise.all((admRes.results || []).map(r => decodeAdmission(env, r)))
  if (admissions.length === 0) {
    return { admissions: [], activeAdmissionId: null, entries: [], medications: [], medLogs: [] }
  }

  const targetAdm = admissions.find(a => a.id === reqAdmId) || admissions[0]

  const [entryRes, medRes, logRes] = await Promise.all([
    env.DB.prepare('SELECT * FROM hospital_entries WHERE admission_id = ? AND user_id = ? ORDER BY recorded_at DESC, id DESC LIMIT 500')
      .bind(targetAdm.id, user.id)
      .all<EntryRow>(),
    env.DB.prepare('SELECT * FROM hospital_medications WHERE admission_id = ? AND user_id = ? ORDER BY active DESC, id DESC')
      .bind(targetAdm.id, user.id)
      .all<MedRow>(),
    env.DB.prepare('SELECT * FROM hospital_med_logs WHERE admission_id = ? AND user_id = ? ORDER BY taken_at DESC, id DESC LIMIT 300')
      .bind(targetAdm.id, user.id)
      .all<MedLogRow>(),
  ])

  const [entries, medications, medLogs] = await Promise.all([
    Promise.all((entryRes.results || []).map(r => decodeEntry(env, r))),
    Promise.all((medRes.results || []).map(r => decodeMed(env, r))),
    Promise.all((logRes.results || []).map(r => decodeMedLog(env, r))),
  ])

  return {
    admissions,
    activeAdmissionId: targetAdm.id,
    entries,
    medications,
    medLogs,
  }
}

export async function createAdmission(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  const status = (VALID_STATUSES.includes(body.status as AdmissionStatus) ? body.status : 'admitted') as AdmissionStatus
  const admitDate = checkYmd(body.admitDate, '入院日期', true)
  const dischargeDate = checkYmd(body.dischargeDate, '出院日期')
  const surgeryDate = checkYmd(body.surgeryDate, '手术日期')

  const secret: HospitalAdmissionSecret = {
    patientName: str(body.patientName, '就诊人', { required: true, max: 40 }),
    hospital: str(body.hospital, '医院名称', { max: 80 }),
    department: str(body.department, '科室', { max: 60 }),
    bedNo: str(body.bedNo, '床号', { max: 20 }),
    doctor: str(body.doctor, '主治医生', { max: 40 }),
    diagnosis: str(body.diagnosis, '入院诊断', { max: 200 }),
    notes: str(body.notes, '备注', { max: 1000 }),
  }

  const ts = now()
  const cipher = await encryptJson(env.VAULT_KEY, user.id, secret)
  const res = await env.DB.prepare(
    'INSERT INTO hospital_admissions (user_id, status, admit_date, discharge_date, surgery_date, sort, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).bind(user.id, status, admitDate, dischargeDate, surgeryDate, 0, cipher, ts, ts).run()

  const id = Number(res.meta.last_row_id)
  const created = await env.DB.prepare('SELECT * FROM hospital_admissions WHERE id = ?').bind(id).first<AdmissionRow>()
  return decodeAdmission(env, created!)
}

export async function updateAdmission(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = Number(params.id)
  const existingRow = await ensureAdmissionOwned(env, user.id, id)
  const existing = await decodeAdmission(env, existingRow)
  const body = await readJson(req)

  const status = body.status !== undefined
    ? (VALID_STATUSES.includes(body.status as AdmissionStatus) ? body.status as AdmissionStatus : existing.status)
    : existing.status
  const admitDate = body.admitDate !== undefined ? checkYmd(body.admitDate, '入院日期', true) : existing.admitDate
  const dischargeDate = body.dischargeDate !== undefined ? checkYmd(body.dischargeDate, '出院日期') : existing.dischargeDate
  const surgeryDate = body.surgeryDate !== undefined ? checkYmd(body.surgeryDate, '手术日期') : existing.surgeryDate

  const secret: HospitalAdmissionSecret = {
    patientName: body.patientName !== undefined ? str(body.patientName, '就诊人', { required: true, max: 40 }) : existing.patientName,
    hospital: body.hospital !== undefined ? str(body.hospital, '医院名称', { max: 80 }) : existing.hospital,
    department: body.department !== undefined ? str(body.department, '科室', { max: 60 }) : existing.department,
    bedNo: body.bedNo !== undefined ? str(body.bedNo, '床号', { max: 20 }) : existing.bedNo,
    doctor: body.doctor !== undefined ? str(body.doctor, '主治医生', { max: 40 }) : existing.doctor,
    diagnosis: body.diagnosis !== undefined ? str(body.diagnosis, '入院诊断', { max: 200 }) : existing.diagnosis,
    notes: body.notes !== undefined ? str(body.notes, '备注', { max: 1000 }) : existing.notes,
  }

  const ts = now()
  const cipher = await encryptJson(env.VAULT_KEY, user.id, secret)
  await env.DB.prepare(
    'UPDATE hospital_admissions SET status = ?, admit_date = ?, discharge_date = ?, surgery_date = ?, data = ?, updated_at = ? WHERE id = ? AND user_id = ?',
  ).bind(status, admitDate, dischargeDate, surgeryDate, cipher, ts, id, user.id).run()

  const updated = await env.DB.prepare('SELECT * FROM hospital_admissions WHERE id = ?').bind(id).first<AdmissionRow>()
  return decodeAdmission(env, updated!)
}

export async function deleteAdmission(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = Number(params.id)
  await ensureAdmissionOwned(env, user.id, id)
  await env.DB.prepare('DELETE FROM hospital_admissions WHERE id = ? AND user_id = ?').bind(id, user.id).run()
  return { deleted: true }
}

export async function createEntry(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  const admissionId = Number(body.admissionId)
  await ensureAdmissionOwned(env, user.id, admissionId)

  const entryType = body.entryType as EntryType
  if (!VALID_ENTRY_TYPES.includes(entryType))
    throw new ApiError(400, '不支持的记录类型')

  const recordedAt = Number(body.recordedAt) > 0 ? Math.floor(Number(body.recordedAt)) : now()
  if (!body.payload || typeof body.payload !== 'object')
    throw new ApiError(400, '记录内容不能为空')

  const ts = now()
  const cipher = await encryptJson(env.VAULT_KEY, user.id, body.payload)
  const res = await env.DB.prepare(
    'INSERT INTO hospital_entries (user_id, admission_id, entry_type, recorded_at, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).bind(user.id, admissionId, entryType, recordedAt, cipher, ts, ts).run()

  const id = Number(res.meta.last_row_id)
  const created = await env.DB.prepare('SELECT * FROM hospital_entries WHERE id = ?').bind(id).first<EntryRow>()
  return decodeEntry(env, created!)
}

export async function updateEntry(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = Number(params.id)
  const existing = await env.DB.prepare('SELECT * FROM hospital_entries WHERE id = ? AND user_id = ?').bind(id, user.id).first<EntryRow>()
  if (!existing)
    throw new ApiError(404, '记录不存在')

  const body = await readJson(req)
  const recordedAt = body.recordedAt !== undefined && Number(body.recordedAt) > 0 ? Math.floor(Number(body.recordedAt)) : existing.recorded_at
  const payload = body.payload && typeof body.payload === 'object' ? body.payload : await decryptRow(env, user.id, existing.data)

  const ts = now()
  const cipher = await encryptJson(env.VAULT_KEY, user.id, payload)
  await env.DB.prepare(
    'UPDATE hospital_entries SET recorded_at = ?, data = ?, updated_at = ? WHERE id = ? AND user_id = ?',
  ).bind(recordedAt, cipher, ts, id, user.id).run()

  const updated = await env.DB.prepare('SELECT * FROM hospital_entries WHERE id = ?').bind(id).first<EntryRow>()
  return decodeEntry(env, updated!)
}

export async function deleteEntry(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = Number(params.id)
  const res = await env.DB.prepare('DELETE FROM hospital_entries WHERE id = ? AND user_id = ?').bind(id, user.id).run()
  if (!res.meta.changes)
    throw new ApiError(404, '记录不存在')
  return { deleted: true }
}

export async function createMedication(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  const admissionId = Number(body.admissionId)
  await ensureAdmissionOwned(env, user.id, admissionId)

  const orderType = (VALID_ORDER_TYPES.includes(body.orderType as MedOrderType) ? body.orderType : 'long') as MedOrderType
  const active = body.active === false ? 0 : 1
  const startDate = body.startDate ? checkYmd(body.startDate, '开始日期', true) : todayYmd()
  const endDate = checkYmd(body.endDate, '结束日期')

  const secret: HospitalMedicationSecret = {
    name: str(body.name, '药品名称', { required: true, max: 80 }),
    dose: str(body.dose, '剂量规格', { max: 60 }),
    route: (str(body.route, '给药途径', { max: 20 }) || 'oral') as HospitalMedicationSecret['route'],
    frequency: str(body.frequency, '频次', { max: 40 }),
    purpose: str(body.purpose, '用途', { max: 120 }),
    sideEffects: str(body.sideEffects, '不良反应', { max: 200 }),
    notes: str(body.notes, '备注', { max: 400 }),
  }

  const ts = now()
  const cipher = await encryptJson(env.VAULT_KEY, user.id, secret)
  const res = await env.DB.prepare(
    'INSERT INTO hospital_medications (user_id, admission_id, order_type, active, start_date, end_date, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).bind(user.id, admissionId, orderType, active, startDate, endDate, cipher, ts, ts).run()

  const id = Number(res.meta.last_row_id)
  const created = await env.DB.prepare('SELECT * FROM hospital_medications WHERE id = ?').bind(id).first<MedRow>()
  return decodeMed(env, created!)
}

export async function updateMedication(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = Number(params.id)
  const existingRow = await env.DB.prepare('SELECT * FROM hospital_medications WHERE id = ? AND user_id = ?').bind(id, user.id).first<MedRow>()
  if (!existingRow)
    throw new ApiError(404, '医嘱不存在')

  const existing = await decodeMed(env, existingRow)
  const body = await readJson(req)

  const orderType = body.orderType !== undefined
    ? (VALID_ORDER_TYPES.includes(body.orderType as MedOrderType) ? body.orderType as MedOrderType : existing.orderType)
    : existing.orderType
  const active = body.active !== undefined ? (body.active ? 1 : 0) : (existing.active ? 1 : 0)
  const startDate = body.startDate !== undefined ? checkYmd(body.startDate, '开始日期', true) : existing.startDate
  const endDate = body.endDate !== undefined ? checkYmd(body.endDate, '结束日期') : existing.endDate

  const secret: HospitalMedicationSecret = {
    name: body.name !== undefined ? str(body.name, '药品名称', { required: true, max: 80 }) : existing.name,
    dose: body.dose !== undefined ? str(body.dose, '剂量规格', { max: 60 }) : existing.dose,
    route: body.route !== undefined ? (str(body.route, '给药途径', { max: 20 }) as HospitalMedicationSecret['route']) : existing.route,
    frequency: body.frequency !== undefined ? str(body.frequency, '频次', { max: 40 }) : existing.frequency,
    purpose: body.purpose !== undefined ? str(body.purpose, '用途', { max: 120 }) : existing.purpose,
    sideEffects: body.sideEffects !== undefined ? str(body.sideEffects, '不良反应', { max: 200 }) : existing.sideEffects,
    notes: body.notes !== undefined ? str(body.notes, '备注', { max: 400 }) : existing.notes,
  }

  const ts = now()
  const cipher = await encryptJson(env.VAULT_KEY, user.id, secret)
  await env.DB.prepare(
    'UPDATE hospital_medications SET order_type = ?, active = ?, start_date = ?, end_date = ?, data = ?, updated_at = ? WHERE id = ? AND user_id = ?',
  ).bind(orderType, active, startDate, endDate, cipher, ts, id, user.id).run()

  const updated = await env.DB.prepare('SELECT * FROM hospital_medications WHERE id = ?').bind(id).first<MedRow>()
  return decodeMed(env, updated!)
}

export async function deleteMedication(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = Number(params.id)
  const res = await env.DB.prepare('DELETE FROM hospital_medications WHERE id = ? AND user_id = ?').bind(id, user.id).run()
  if (!res.meta.changes)
    throw new ApiError(404, '医嘱不存在')
  return { deleted: true }
}

export async function createMedLog(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  const medicationId = Number(body.medicationId)
  const med = await env.DB.prepare('SELECT * FROM hospital_medications WHERE id = ? AND user_id = ?')
    .bind(medicationId, user.id)
    .first<MedRow>()
  if (!med)
    throw new ApiError(404, '医嘱不存在')

  const takenAt = Number(body.takenAt) > 0 ? Math.floor(Number(body.takenAt)) : now()
  const secret: HospitalMedLogSecret = {
    note: str(body.note, '备注', { max: 200 }),
    reaction: str(body.reaction, '用药反应', { max: 200 }) || undefined,
  }

  const ts = now()
  const cipher = await encryptJson(env.VAULT_KEY, user.id, secret)
  const res = await env.DB.prepare(
    'INSERT INTO hospital_med_logs (user_id, admission_id, medication_id, taken_at, data, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).bind(user.id, med.admission_id, medicationId, takenAt, cipher, ts).run()

  const id = Number(res.meta.last_row_id)
  const created = await env.DB.prepare('SELECT * FROM hospital_med_logs WHERE id = ?').bind(id).first<MedLogRow>()
  return decodeMedLog(env, created!)
}

export async function deleteMedLog(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = Number(params.id)
  const res = await env.DB.prepare('DELETE FROM hospital_med_logs WHERE id = ? AND user_id = ?').bind(id, user.id).run()
  if (!res.meta.changes)
    throw new ApiError(404, '用药记录不存在')
  return { deleted: true }
}
