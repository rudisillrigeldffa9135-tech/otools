import type { CycleUnit, PresetType, PricingMode, RenewMode } from './calc'

export interface ScenePreset {
  id: PresetType
  name: string
  shortName: string
  desc: string
  icon: string
  color: string
  defaultPricing: PricingMode
  defaultRenew: RenewMode
  defaultCycleUnit: CycleUnit
  defaultCycleCount: number
  defaultRemindDays: number[]
  defaultEmoji: string
}

export const SCENE_PRESETS: ScenePreset[] = [
  {
    id: 'sub',
    name: '数字订阅 / 会员',
    shortName: '订阅会员',
    desc: '流媒体、云盘、AI 工具、电商会员等定额或联合拆卖订阅',
    icon: 'i-carbon-renew',
    color: 'blue',
    defaultPricing: 'fixed',
    defaultRenew: 'auto',
    defaultCycleUnit: 'month',
    defaultCycleCount: 1,
    defaultRemindDays: [3, 1],
    defaultEmoji: '💳',
  },
  {
    id: 'car_ins',
    name: '车险保单',
    shortName: '车险保单',
    desc: '交强险+车船税+商业险拆算、返现追踪、多保司比价与历年净保费波动',
    icon: 'i-carbon-car',
    color: 'orange',
    defaultPricing: 'variable',
    defaultRenew: 'manual',
    defaultCycleUnit: 'year',
    defaultCycleCount: 1,
    defaultRemindDays: [30, 7, 1],
    defaultEmoji: '🚗',
  },
  {
    id: 'insurance',
    name: '人身 / 家庭保险',
    shortName: '家庭保险',
    desc: '百万医疗险（随年龄浮动）、重疾险（按期缴费进度）、意外险与家财险',
    icon: 'i-carbon-security',
    color: 'pink',
    defaultPricing: 'variable',
    defaultRenew: 'auto',
    defaultCycleUnit: 'year',
    defaultCycleCount: 1,
    defaultRemindDays: [15, 3],
    defaultEmoji: '🛡️',
  },
  {
    id: 'cloud',
    name: '云服务 / 域名',
    shortName: '云与域名',
    desc: 'VPS 服务器、域名续费、SSL 证书，支持首年特惠刺客价预警',
    icon: 'i-carbon-cloud',
    color: 'teal',
    defaultPricing: 'variable',
    defaultRenew: 'manual',
    defaultCycleUnit: 'year',
    defaultCycleCount: 1,
    defaultRemindDays: [30, 7, 1],
    defaultEmoji: '☁️',
  },
  {
    id: 'utility',
    name: '宽带 / 物业 / 生活契约',
    shortName: '生活契约',
    desc: '宽带合约优惠期、物业管理费、采暖费、停车包月等周期支出',
    icon: 'i-carbon-home',
    color: 'green',
    defaultPricing: 'fixed',
    defaultRenew: 'manual',
    defaultCycleUnit: 'year',
    defaultCycleCount: 1,
    defaultRemindDays: [15, 3],
    defaultEmoji: '🏠',
  },
]

export const PRESET_NAME_MAP: Record<PresetType, string> = {
  sub: '订阅会员',
  car_ins: '车险保单',
  insurance: '家庭保险',
  cloud: '云与域名',
  utility: '生活契约',
}

export function getScenePreset(id: PresetType): ScenePreset {
  return SCENE_PRESETS.find(p => p.id === id) || SCENE_PRESETS[0]
}

export interface BrandTemplate {
  name: string
  vendor: string
  emoji: string
  color: string
  preset: PresetType
  currency: string
  cycleUnit: CycleUnit
  cycleCount: number
  suggestedYuan?: number
  cancelUrl?: string
}

export const POPULAR_BRANDS: BrandTemplate[] = [
  { name: 'iCloud+ 200GB', vendor: 'Apple', emoji: '☁️', color: 'blue', preset: 'sub', currency: 'CNY', cycleUnit: 'month', cycleCount: 1, suggestedYuan: 21, cancelUrl: 'iPhone 设置 → Apple 账户 → 订阅' },
  { name: '88VIP 会员', vendor: '淘宝天猫', emoji: '🛍️', color: 'orange', preset: 'sub', currency: 'CNY', cycleUnit: 'year', cycleCount: 1, suggestedYuan: 88 },
  { name: '京东 PLUS 会员', vendor: '京东', emoji: '🐶', color: 'red', preset: 'sub', currency: 'CNY', cycleUnit: 'year', cycleCount: 1, suggestedYuan: 99 },
  { name: 'Bilibili 大会员', vendor: '哔哩哔哩', emoji: '📺', color: 'pink', preset: 'sub', currency: 'CNY', cycleUnit: 'year', cycleCount: 1, suggestedYuan: 108 },
  { name: '网易云音乐黑胶 VIP', vendor: '网易云音乐', emoji: '🎵', color: 'red', preset: 'sub', currency: 'CNY', cycleUnit: 'year', cycleCount: 1, suggestedYuan: 88 },
  { name: '腾讯视频 VIP', vendor: '腾讯视频', emoji: '🎬', color: 'amber', preset: 'sub', currency: 'CNY', cycleUnit: 'year', cycleCount: 1, suggestedYuan: 158 },
  { name: '百度网盘 SVIP', vendor: '百度', emoji: '💾', color: 'indigo', preset: 'sub', currency: 'CNY', cycleUnit: 'year', cycleCount: 1, suggestedYuan: 198 },
  { name: 'ChatGPT Plus', vendor: 'OpenAI', emoji: '🤖', color: 'green', preset: 'sub', currency: 'USD', cycleUnit: 'month', cycleCount: 1, suggestedYuan: 20, cancelUrl: 'https://chatgpt.com/#settings/Subscription' },
  { name: 'Claude Pro', vendor: 'Anthropic', emoji: '🧠', color: 'amber', preset: 'sub', currency: 'USD', cycleUnit: 'month', cycleCount: 1, suggestedYuan: 20 },
  { name: 'GitHub Copilot', vendor: 'GitHub', emoji: '🐙', color: 'purple', preset: 'sub', currency: 'USD', cycleUnit: 'month', cycleCount: 1, suggestedYuan: 10, cancelUrl: 'https://github.com/settings/billing' },
  { name: 'Netflix', vendor: 'Netflix', emoji: '🍿', color: 'red', preset: 'sub', currency: 'HKD', cycleUnit: 'month', cycleCount: 1, suggestedYuan: 93 },
  { name: 'Spotify Premium', vendor: 'Spotify', emoji: '🎧', color: 'green', preset: 'sub', currency: 'HKD', cycleUnit: 'month', cycleCount: 1, suggestedYuan: 68 },
  { name: '爱车年度车险', vendor: '平安车险', emoji: '🚗', color: 'orange', preset: 'car_ins', currency: 'CNY', cycleUnit: 'year', cycleCount: 1 },
  { name: '百万医疗险', vendor: '蚂蚁保/众安', emoji: '🏥', color: 'pink', preset: 'insurance', currency: 'CNY', cycleUnit: 'year', cycleCount: 1 },
  { name: '云服务器 VPS', vendor: '阿里云', emoji: '🖥️', color: 'teal', preset: 'cloud', currency: 'CNY', cycleUnit: 'year', cycleCount: 1 },
  { name: '个人域名续费', vendor: 'Cloudflare', emoji: '🌐', color: 'indigo', preset: 'cloud', currency: 'USD', cycleUnit: 'year', cycleCount: 1, suggestedYuan: 10.44 },
  { name: '家庭宽带套餐', vendor: '中国电信', emoji: '📡', color: 'blue', preset: 'utility', currency: 'CNY', cycleUnit: 'year', cycleCount: 1 },
  { name: '小区物业费', vendor: '物业中心', emoji: '🏢', color: 'green', preset: 'utility', currency: 'CNY', cycleUnit: 'year', cycleCount: 1 },
]

export interface InsurerPreset {
  name: string
  shortName: string
  phone: string
}

/** 国内主流车险承保保司与一键报案电话 */
export const CAR_INSURERS: InsurerPreset[] = [
  { name: '人保车险', shortName: '人保', phone: '95518' },
  { name: '平安车险', shortName: '平安', phone: '95511' },
  { name: '太平洋车险', shortName: '太保', phone: '95500' },
  { name: '国寿财险', shortName: '国寿财', phone: '95519' },
  { name: '大地车险', shortName: '大地', phone: '95590' },
  { name: '阳光车险', shortName: '阳光', phone: '95510' },
  { name: '中华联合车险', shortName: '中华联合', phone: '95585' },
  { name: '众安车险', shortName: '众安', phone: '10109955' },
  { name: '比亚迪财险', shortName: '比亚迪', phone: '4008303666' },
]

/** 车险常见 NCD 无赔款优待系数快捷选项 */
export const NCD_FACTORS = [
  { value: 0.5, label: '0.5 (4~5年未出险)' },
  { value: 0.6, label: '0.6 (连续3年未出险)' },
  { value: 0.7, label: '0.7 (连续2年未出险)' },
  { value: 0.85, label: '0.85 (上年未出险)' },
  { value: 1.0, label: '1.0 (新车 / 上年出险1次)' },
  { value: 1.25, label: '1.25 (上年出险2次)' },
  { value: 1.5, label: '1.5 (上年出险3次)' },
]

export const CARD_COLORS: { id: string, label: string, hex: string, gradient: string }[] = [
  { id: '', label: '默认蓝紫', hex: '#4f6ef7', gradient: 'linear-gradient(135deg, #4f6ef7, #8b5cf6)' },
  { id: 'orange', label: '活力橙', hex: '#f97316', gradient: 'linear-gradient(135deg, #f97316, #f59e0b)' },
  { id: 'red', label: '珊瑚红', hex: '#ef4444', gradient: 'linear-gradient(135deg, #f43f5e, #f97316)' },
  { id: 'amber', label: '琥珀金', hex: '#f59e0b', gradient: 'linear-gradient(135deg, #f59e0b, #eab308)' },
  { id: 'green', label: '翡翠绿', hex: '#10b981', gradient: 'linear-gradient(135deg, #22c55e, #14b8a6)' },
  { id: 'teal', label: '青碧色', hex: '#14b8a6', gradient: 'linear-gradient(135deg, #14b8a6, #0ea5e9)' },
  { id: 'blue', label: '晴空蓝', hex: '#3b82f6', gradient: 'linear-gradient(135deg, #3b82f6, #6366f1)' },
  { id: 'indigo', label: '靛青蓝', hex: '#6366f1', gradient: 'linear-gradient(135deg, #6366f1, #a855f7)' },
  { id: 'purple', label: '极光紫', hex: '#8b5cf6', gradient: 'linear-gradient(135deg, #a855f7, #ec4899)' },
  { id: 'pink', label: '樱花粉', hex: '#ec4899', gradient: 'linear-gradient(135deg, #ec4899, #f43f5e)' },
  { id: 'gray', label: '沉稳灰', hex: '#64748b', gradient: 'linear-gradient(135deg, #64748b, #334155)' },
]

export function getCardColor(id: string) {
  return CARD_COLORS.find(c => c.id === id) || CARD_COLORS[0]
}

export const COMMON_CURRENCIES = ['CNY', 'USD', 'HKD', 'JPY', 'EUR', 'GBP', 'SGD', 'TWD', 'CAD', 'AUD', 'TRY']
