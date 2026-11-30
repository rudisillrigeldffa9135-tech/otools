import type {
  EventCategory,
  EventFieldDefinition,
  EventMode,
  EventRecord,
  EventRecordSecret,
  EventRelation,
  EventRelationType,
} from '../../src/pages-tools/events/types'
import type { Env } from './lib'
import { addDaysYmd, calcDurationDays, todayYmd } from '../../src/pages-tools/events/calc'
import { EVENT_CATEGORY_PRESETS } from '../../src/pages-tools/events/presets'
import { requireUser } from './auth'
import { decryptJson, encryptJson } from './crypto'
import { ApiError, now, readJson } from './lib'

async function readBody<T>(req: Request): Promise<T> {
  return (await readJson(req)) as T
}

interface CategoryRow {
  id: number
  user_id: number
  name: string
  description: string
  icon: string
  color: string
  event_mode: string
  fields_schema: string
  sort: number
  created_at: number
  updated_at: number
}

interface RecordRow {
  id: number
  user_id: number
  category_id: number
  start_date: string
  end_date: string | null
  start_time: string
  end_time: string
  rating: number | null
  data: string
  created_at: number
  updated_at: number
}

interface MetricRow {
  id: number
  record_id: number
  user_id: number
  category_id: number
  field_key: string
  num_value: number
  unit: string
  recorded_date: string
}

interface RelationRow {
  id: number
  user_id: number
  source_record_id: number
  target_record_id: number
  relation_type: string
  note: string
  created_at: number
}

function parseId(value: unknown, label = 'ID') {
  const n = Number(value)
  if (!Number.isInteger(n) || n <= 0)
    throw new ApiError(400, `无效的${label}`)
  return n
}

function parseSchema(raw: string): EventFieldDefinition[] {
  try {
    return JSON.parse(raw) as EventFieldDefinition[]
  }
  catch {
    return []
  }
}

function toCategory(row: CategoryRow): EventCategory {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    icon: row.icon,
    color: row.color,
    eventMode: (row.event_mode as EventMode) || 'both',
    fieldsSchema: parseSchema(row.fields_schema),
    sort: row.sort,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

async function decryptRecord(env: Env, row: RecordRow): Promise<EventRecord> {
  let secret: EventRecordSecret
  try {
    secret = await decryptJson<EventRecordSecret>(env.VAULT_KEY, row.user_id, row.data)
  }
  catch (e) {
    console.error(e)
    throw new ApiError(500, '事件记录解密失败，VAULT_KEY 可能被更换过')
  }
  return {
    id: row.id,
    categoryId: row.category_id,
    startDate: row.start_date,
    endDate: row.end_date,
    startTime: row.start_time,
    endTime: row.end_time,
    rating: row.rating,
    title: secret.title || '',
    tags: Array.isArray(secret.tags) ? secret.tags : [],
    location: secret.location || '',
    payload: secret.payload || {},
    notes: secret.notes || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

async function syncMetrics(
  env: Env,
  params: {
    recordId: number
    userId: number
    categoryId: number
    recordedDate: string
    payload: Record<string, unknown>
    fieldsSchema: EventFieldDefinition[]
  },
) {
  await env.DB.prepare('DELETE FROM event_metrics WHERE record_id = ?').bind(params.recordId).run()

  for (const field of params.fieldsSchema) {
    if (field.type !== 'number' && field.type !== 'rating')
      continue
    const rawVal = params.payload[field.key]
    if (rawVal === null || rawVal === undefined || rawVal === '')
      continue
    const numVal = Number(rawVal)
    if (!Number.isFinite(numVal))
      continue

    await env.DB.prepare(
      'INSERT INTO event_metrics (record_id, user_id, category_id, field_key, num_value, unit, recorded_date) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(
        params.recordId,
        params.userId,
        params.categoryId,
        field.key,
        numVal,
        field.unit || '',
        params.recordedDate,
      )
      .run()
  }
}

// ==================== Overview & Categories ====================

export async function overview(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const catRes = await env.DB.prepare(
    'SELECT * FROM event_categories WHERE user_id = ? ORDER BY sort ASC, id ASC',
  )
    .bind(user.id)
    .all<CategoryRow>()

  const recRes = await env.DB.prepare(
    'SELECT * FROM event_records WHERE user_id = ? ORDER BY start_date DESC, id DESC LIMIT 1000',
  )
    .bind(user.id)
    .all<RecordRow>()

  const categories = catRes.results.map(toCategory)
  const records = await Promise.all(recRes.results.map(r => decryptRecord(env, r)))

  return { categories, records }
}

export async function createCategory(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readBody<{
    name?: string
    description?: string
    icon?: string
    color?: string
    eventMode?: EventMode
    fieldsSchema?: EventFieldDefinition[]
    sort?: number
  }>(req)

  const name = body.name?.trim()
  if (!name)
    throw new ApiError(400, '记录项目名称不能为空')

  const ts = now()
  const res = await env.DB.prepare(
    'INSERT INTO event_categories (user_id, name, description, icon, color, event_mode, fields_schema, sort, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(
      user.id,
      name,
      body.description?.trim() || '',
      body.icon || 'i-carbon-flag',
      body.color || '#3b82f6',
      body.eventMode || 'both',
      JSON.stringify(body.fieldsSchema || []),
      body.sort ?? 0,
      ts,
      ts,
    )
    .run()

  const row = await env.DB.prepare('SELECT * FROM event_categories WHERE id = ?')
    .bind(res.meta.last_row_id)
    .first<CategoryRow>()

  return toCategory(row!)
}

export async function seedPresets(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readBody<{ presetKeys?: string[] }>(req).catch(() => ({ presetKeys: undefined }))

  const existing = await env.DB.prepare('SELECT name FROM event_categories WHERE user_id = ?')
    .bind(user.id)
    .all<{ name: string }>()
  const existingNames = new Set(existing.results.map(r => r.name))

  const targets = body.presetKeys?.length
    ? EVENT_CATEGORY_PRESETS.filter(p => body.presetKeys!.includes(p.presetKey))
    : EVENT_CATEGORY_PRESETS

  const ts = now()
  const created: EventCategory[] = []
  let sortIdx = existing.results.length

  for (const preset of targets) {
    if (existingNames.has(preset.name))
      continue
    const res = await env.DB.prepare(
      'INSERT INTO event_categories (user_id, name, description, icon, color, event_mode, fields_schema, sort, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(
        user.id,
        preset.name,
        preset.description,
        preset.icon,
        preset.color,
        preset.eventMode,
        JSON.stringify(preset.fieldsSchema),
        sortIdx++,
        ts,
        ts,
      )
      .run()
    const row = await env.DB.prepare('SELECT * FROM event_categories WHERE id = ?')
      .bind(res.meta.last_row_id)
      .first<CategoryRow>()
    if (row)
      created.push(toCategory(row))
  }

  return { created }
}

export async function updateCategory(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = parseId(params.id, '项目 ID')
  const existing = await env.DB.prepare('SELECT * FROM event_categories WHERE id = ? AND user_id = ?')
    .bind(id, user.id)
    .first<CategoryRow>()
  if (!existing)
    throw new ApiError(404, '记录项目不存在')

  const body = await readBody<Partial<{
    name: string
    description: string
    icon: string
    color: string
    eventMode: EventMode
    fieldsSchema: EventFieldDefinition[]
    sort: number
  }>>(req)

  const ts = now()
  await env.DB.prepare(
    'UPDATE event_categories SET name = ?, description = ?, icon = ?, color = ?, event_mode = ?, fields_schema = ?, sort = ?, updated_at = ? WHERE id = ? AND user_id = ?',
  )
    .bind(
      body.name?.trim() || existing.name,
      body.description !== undefined ? body.description.trim() : existing.description,
      body.icon || existing.icon,
      body.color || existing.color,
      body.eventMode || existing.event_mode,
      body.fieldsSchema !== undefined ? JSON.stringify(body.fieldsSchema) : existing.fields_schema,
      body.sort !== undefined ? body.sort : existing.sort,
      ts,
      id,
      user.id,
    )
    .run()

  const updated = await env.DB.prepare('SELECT * FROM event_categories WHERE id = ?')
    .bind(id)
    .first<CategoryRow>()
  return toCategory(updated!)
}

export async function deleteCategory(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = parseId(params.id, '项目 ID')
  await env.DB.prepare('DELETE FROM event_categories WHERE id = ? AND user_id = ?')
    .bind(id, user.id)
    .run()
  return { deleted: true }
}

// ==================== Records ====================

export async function createRecord(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readBody<{
    categoryId: number
    title: string
    startDate: string
    endDate?: string | null
    startTime?: string
    endTime?: string
    rating?: number | null
    tags?: string[]
    location?: string
    payload?: Record<string, unknown>
    notes?: string
  }>(req)

  if (!body.categoryId || !body.title?.trim() || !body.startDate)
    throw new ApiError(400, '缺少必填字段（记录项目、标题或日期）')

  const cat = await env.DB.prepare('SELECT * FROM event_categories WHERE id = ? AND user_id = ?')
    .bind(body.categoryId, user.id)
    .first<CategoryRow>()
  if (!cat)
    throw new ApiError(404, '记录项目不存在')

  const secret: EventRecordSecret = {
    title: body.title.trim(),
    tags: Array.isArray(body.tags) ? body.tags : [],
    location: body.location?.trim() || '',
    payload: body.payload || {},
    notes: body.notes || '',
  }
  const cipher = await encryptJson(env.VAULT_KEY, user.id, secret)
  const ts = now()

  const res = await env.DB.prepare(
    'INSERT INTO event_records (user_id, category_id, start_date, end_date, start_time, end_time, rating, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(
      user.id,
      body.categoryId,
      body.startDate,
      body.endDate || null,
      body.startTime || '',
      body.endTime || '',
      body.rating ?? null,
      cipher,
      ts,
      ts,
    )
    .run()

  const recordId = res.meta.last_row_id
  await syncMetrics(env, {
    recordId,
    userId: user.id,
    categoryId: body.categoryId,
    recordedDate: body.startDate,
    payload: secret.payload,
    fieldsSchema: parseSchema(cat.fields_schema),
  })

  const row = await env.DB.prepare('SELECT * FROM event_records WHERE id = ?')
    .bind(recordId)
    .first<RecordRow>()
  return decryptRecord(env, row!)
}

export async function updateRecord(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = parseId(params.id, '记录 ID')
  const existingRow = await env.DB.prepare('SELECT * FROM event_records WHERE id = ? AND user_id = ?')
    .bind(id, user.id)
    .first<RecordRow>()
  if (!existingRow)
    throw new ApiError(404, '事件记录不存在')

  const existingDecrypted = await decryptRecord(env, existingRow)
  const body = await readBody<Partial<{
    categoryId: number
    title: string
    startDate: string
    endDate: string | null
    startTime: string
    endTime: string
    rating: number | null
    tags: string[]
    location: string
    payload: Record<string, unknown>
    notes: string
  }>>(req)

  const targetCatId = body.categoryId || existingRow.category_id
  const cat = await env.DB.prepare('SELECT * FROM event_categories WHERE id = ? AND user_id = ?')
    .bind(targetCatId, user.id)
    .first<CategoryRow>()
  if (!cat)
    throw new ApiError(404, '记录项目不存在')

  const nextSecret: EventRecordSecret = {
    title: body.title !== undefined ? body.title.trim() : existingDecrypted.title,
    tags: body.tags !== undefined ? body.tags : existingDecrypted.tags,
    location: body.location !== undefined ? body.location.trim() : existingDecrypted.location,
    payload: body.payload !== undefined ? body.payload : existingDecrypted.payload,
    notes: body.notes !== undefined ? body.notes : existingDecrypted.notes,
  }
  const cipher = await encryptJson(env.VAULT_KEY, user.id, nextSecret)
  const nextStartDate = body.startDate || existingRow.start_date
  const ts = now()

  await env.DB.prepare(
    'UPDATE event_records SET category_id = ?, start_date = ?, end_date = ?, start_time = ?, end_time = ?, rating = ?, data = ?, updated_at = ? WHERE id = ? AND user_id = ?',
  )
    .bind(
      targetCatId,
      nextStartDate,
      body.endDate !== undefined ? body.endDate : existingRow.end_date,
      body.startTime !== undefined ? body.startTime : existingRow.start_time,
      body.endTime !== undefined ? body.endTime : existingRow.end_time,
      body.rating !== undefined ? body.rating : existingRow.rating,
      cipher,
      ts,
      id,
      user.id,
    )
    .run()

  await syncMetrics(env, {
    recordId: id,
    userId: user.id,
    categoryId: targetCatId,
    recordedDate: nextStartDate,
    payload: nextSecret.payload,
    fieldsSchema: parseSchema(cat.fields_schema),
  })

  const updated = await env.DB.prepare('SELECT * FROM event_records WHERE id = ?')
    .bind(id)
    .first<RecordRow>()
  return decryptRecord(env, updated!)
}

export async function deleteRecord(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = parseId(params.id, '记录 ID')
  await env.DB.prepare('DELETE FROM event_records WHERE id = ? AND user_id = ?')
    .bind(id, user.id)
    .run()
  return { deleted: true }
}

// ==================== Event Context & Relations ====================

export async function getRecordContext(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = parseId(params.id, '记录 ID')
  const url = new URL(req.url)
  const windowDays = Math.min(Number(url.searchParams.get('windowDays') || 7), 90)

  const targetRow = await env.DB.prepare('SELECT * FROM event_records WHERE id = ? AND user_id = ?')
    .bind(id, user.id)
    .first<RecordRow>()
  if (!targetRow)
    throw new ApiError(404, '事件记录不存在')

  const record = await decryptRecord(env, targetRow)
  const fromDate = addDaysYmd(record.startDate, -windowDays)
  const toDate = addDaysYmd(record.endDate || record.startDate, windowDays)

  const nearbyRes = await env.DB.prepare(
    'SELECT * FROM event_records WHERE user_id = ? AND id != ? AND start_date >= ? AND start_date <= ? ORDER BY start_date ASC',
  )
    .bind(user.id, id, fromDate, toDate)
    .all<RecordRow>()

  const nearby = await Promise.all(nearbyRes.results.map(r => decryptRecord(env, r)))
  const beforeEvents = nearby.filter(r => r.startDate < record.startDate)
  const afterEvents = nearby.filter(r => r.startDate >= record.startDate)

  const relRes = await env.DB.prepare(
    'SELECT * FROM event_relations WHERE user_id = ? AND (source_record_id = ? OR target_record_id = ?)',
  )
    .bind(user.id, id, id)
    .all<RelationRow>()

  const relations: Array<{
    relation: EventRelation
    relatedRecord: EventRecord
    direction: 'outgoing' | 'incoming'
  }> = []

  for (const rel of relRes.results) {
    const isOutgoing = rel.source_record_id === id
    const otherId = isOutgoing ? rel.target_record_id : rel.source_record_id
    const otherRow = await env.DB.prepare('SELECT * FROM event_records WHERE id = ? AND user_id = ?')
      .bind(otherId, user.id)
      .first<RecordRow>()
    if (!otherRow)
      continue
    relations.push({
      relation: {
        id: rel.id,
        sourceRecordId: rel.source_record_id,
        targetRecordId: rel.target_record_id,
        relationType: rel.relation_type as EventRelationType,
        note: rel.note,
        createdAt: rel.created_at,
      },
      relatedRecord: await decryptRecord(env, otherRow),
      direction: isOutgoing ? 'outgoing' : 'incoming',
    })
  }

  return { record, beforeEvents, afterEvents, relations }
}

export async function createRelation(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readBody<{
    sourceRecordId: number
    targetRecordId: number
    relationType?: EventRelationType
    note?: string
  }>(req)

  if (!body.sourceRecordId || !body.targetRecordId || body.sourceRecordId === body.targetRecordId)
    throw new ApiError(400, '无效的关联事件')

  const ts = now()
  const res = await env.DB.prepare(
    'INSERT INTO event_relations (user_id, source_record_id, target_record_id, relation_type, note, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(
      user.id,
      body.sourceRecordId,
      body.targetRecordId,
      body.relationType || 'related',
      body.note || '',
      ts,
    )
    .run()

  return {
    id: res.meta.last_row_id,
    sourceRecordId: body.sourceRecordId,
    targetRecordId: body.targetRecordId,
    relationType: body.relationType || 'related',
    note: body.note || '',
    createdAt: ts,
  }
}

export async function deleteRelation(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = parseId(params.id, '关联 ID')
  await env.DB.prepare('DELETE FROM event_relations WHERE id = ? AND user_id = ?')
    .bind(id, user.id)
    .run()
  return { deleted: true }
}

// ==================== Analytics ====================

export async function analyticsSummary(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const url = new URL(req.url)
  const from = url.searchParams.get('from') || '1970-01-01'
  const to = url.searchParams.get('to') || '2099-12-31'
  const catIdsParam = url.searchParams.get('categoryIds')
  const catFilter = catIdsParam
    ? new Set(catIdsParam.split(',').map(Number).filter(n => n > 0))
    : null

  const allRes = await env.DB.prepare(
    'SELECT * FROM event_records WHERE user_id = ? AND start_date >= ? AND start_date <= ?',
  )
    .bind(user.id, from, to)
    .all<RecordRow>()

  const rows = catFilter ? allRes.results.filter(r => catFilter.has(r.category_id)) : allRes.results
  const decrypted = await Promise.all(rows.map(r => decryptRecord(env, r)))

  // Previous period for delta comparison
  const spanDays = Math.max(calcDurationDays(from, to) || 365, 1)
  const prevFrom = addDaysYmd(from, -spanDays)
  const prevTo = addDaysYmd(from, -1)
  const prevRes = await env.DB.prepare(
    'SELECT * FROM event_records WHERE user_id = ? AND start_date >= ? AND start_date <= ?',
  )
    .bind(user.id, prevFrom, prevTo)
    .all<RecordRow>()
  const prevRows = catFilter ? prevRes.results.filter(r => catFilter.has(r.category_id)) : prevRes.results

  const catMap = new Map<number, { categoryId: number, count: number, totalDays: number }>()
  const tagMap = new Map<string, number>()
  let totalDays = 0
  let rangeCount = 0

  for (const rec of decrypted) {
    const days = calcDurationDays(rec.startDate, rec.endDate) || 0
    if (days > 0) {
      totalDays += days
      rangeCount++
    }
    const c = catMap.get(rec.categoryId) || { categoryId: rec.categoryId, count: 0, totalDays: 0 }
    c.count++
    c.totalDays += days
    catMap.set(rec.categoryId, c)

    for (const tag of rec.tags) {
      tagMap.set(tag, (tagMap.get(tag) || 0) + 1)
    }
  }

  let prevTotalDays = 0
  for (const r of prevRows) {
    prevTotalDays += calcDurationDays(r.start_date, r.end_date) || 0
  }

  const metricRes = await env.DB.prepare(
    'SELECT * FROM event_metrics WHERE user_id = ? AND recorded_date >= ? AND recorded_date <= ?',
  )
    .bind(user.id, from, to)
    .all<MetricRow>()
  const metricRows = catFilter
    ? metricRes.results.filter(m => catFilter.has(m.category_id))
    : metricRes.results

  const metricAgg = new Map<
    string,
    { fieldKey: string, unit: string, count: number, sum: number, min: number, max: number }
  >()
  for (const m of metricRows) {
    const cur = metricAgg.get(m.field_key) || {
      fieldKey: m.field_key,
      unit: m.unit,
      count: 0,
      sum: 0,
      min: m.num_value,
      max: m.num_value,
    }
    cur.count++
    cur.sum += m.num_value
    cur.min = Math.min(cur.min, m.num_value)
    cur.max = Math.max(cur.max, m.num_value)
    if (!cur.unit && m.unit)
      cur.unit = m.unit
    metricAgg.set(m.field_key, cur)
  }

  return {
    totalCount: decrypted.length,
    totalDays,
    avgDays: rangeCount > 0 ? Number((totalDays / rangeCount).toFixed(1)) : 0,
    prevTotalCount: prevRows.length,
    prevTotalDays,
    byCategory: Array.from(catMap.values()).sort((a, b) => b.count - a.count),
    byTag: Array.from(tagMap.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 15),
    metrics: Array.from(metricAgg.values()).map(m => ({
      ...m,
      avg: Number((m.sum / m.count).toFixed(2)),
    })),
  }
}

export async function analyticsTimeseries(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const url = new URL(req.url)
  const categoryId = parseId(url.searchParams.get('categoryId'), '项目 ID')
  const fieldKey = url.searchParams.get('fieldKey')
  if (!fieldKey)
    throw new ApiError(400, '缺少 fieldKey')
  const from = url.searchParams.get('from') || '1970-01-01'
  const to = url.searchParams.get('to') || '2099-12-31'

  const metricRes = await env.DB.prepare(
    'SELECT * FROM event_metrics WHERE user_id = ? AND category_id = ? AND field_key = ? AND recorded_date >= ? AND recorded_date <= ? ORDER BY recorded_date ASC, id ASC',
  )
    .bind(user.id, categoryId, fieldKey, from, to)
    .all<MetricRow>()

  const titleMap = new Map<number, string>()
  for (const m of metricRes.results) {
    if (titleMap.has(m.record_id))
      continue
    const row = await env.DB.prepare('SELECT * FROM event_records WHERE id = ? AND user_id = ?')
      .bind(m.record_id, user.id)
      .first<RecordRow>()
    if (row) {
      const dec = await decryptRecord(env, row)
      titleMap.set(m.record_id, dec.title)
    }
  }

  const overlayRes = await env.DB.prepare(
    'SELECT * FROM event_records WHERE user_id = ? AND category_id != ? AND start_date >= ? AND start_date <= ? ORDER BY start_date ASC LIMIT 60',
  )
    .bind(user.id, categoryId, from, to)
    .all<RecordRow>()
  const overlays = await Promise.all(
    overlayRes.results.map(async (r) => {
      const dec = await decryptRecord(env, r)
      return {
        id: r.id,
        categoryId: r.category_id,
        title: dec.title,
        startDate: r.start_date,
        endDate: r.end_date,
      }
    }),
  )

  return {
    fieldKey,
    unit: metricRes.results[0]?.unit || '',
    points: metricRes.results.map(m => ({
      recordId: m.record_id,
      title: titleMap.get(m.record_id) || '',
      date: m.recorded_date,
      value: m.num_value,
    })),
    overlays,
  }
}

// ==================== Export / Import ====================

export async function exportAll(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const { categories, records } = await overview(req, env)
  return {
    version: 1,
    exportedAt: todayYmd(),
    categories,
    records,
  }
}

export async function importAll(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readBody<{
    categories?: EventCategory[]
    records?: EventRecord[]
  }>(req)

  const existingCats = await env.DB.prepare('SELECT * FROM event_categories WHERE user_id = ?')
    .bind(user.id)
    .all<CategoryRow>()
  const byName = new Map(existingCats.results.map(c => [c.name, c]))
  const catIdMap = new Map<number, number>()

  let importedCats = 0
  let importedRecs = 0
  const ts = now()

  for (const cat of body.categories || []) {
    const match = byName.get(cat.name)
    if (match) {
      catIdMap.set(cat.id, match.id)
    }
    else {
      const res = await env.DB.prepare(
        'INSERT INTO event_categories (user_id, name, description, icon, color, event_mode, fields_schema, sort, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
        .bind(
          user.id,
          cat.name,
          cat.description || '',
          cat.icon || 'i-carbon-flag',
          cat.color || '#3b82f6',
          cat.eventMode || 'both',
          JSON.stringify(cat.fieldsSchema || []),
          cat.sort ?? 0,
          ts,
          ts,
        )
        .run()
      catIdMap.set(cat.id, res.meta.last_row_id)
      importedCats++
    }
  }

  const allCats = await env.DB.prepare('SELECT * FROM event_categories WHERE user_id = ?')
    .bind(user.id)
    .all<CategoryRow>()
  const schemaMap = new Map(allCats.results.map(c => [c.id, parseSchema(c.fields_schema)]))

  for (const rec of body.records || []) {
    const targetCatId = catIdMap.get(rec.categoryId) || rec.categoryId
    if (!schemaMap.has(targetCatId))
      continue

    const secret: EventRecordSecret = {
      title: rec.title,
      tags: rec.tags || [],
      location: rec.location || '',
      payload: rec.payload || {},
      notes: rec.notes || '',
    }
    const cipher = await encryptJson(env.VAULT_KEY, user.id, secret)
    const res = await env.DB.prepare(
      'INSERT INTO event_records (user_id, category_id, start_date, end_date, start_time, end_time, rating, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(
        user.id,
        targetCatId,
        rec.startDate,
        rec.endDate || null,
        rec.startTime || '',
        rec.endTime || '',
        rec.rating ?? null,
        cipher,
        ts,
        ts,
      )
      .run()

    await syncMetrics(env, {
      recordId: res.meta.last_row_id,
      userId: user.id,
      categoryId: targetCatId,
      recordedDate: rec.startDate,
      payload: secret.payload,
      fieldsSchema: schemaMap.get(targetCatId)!,
    })
    importedRecs++
  }

  return { importedCats, importedRecs }
}
