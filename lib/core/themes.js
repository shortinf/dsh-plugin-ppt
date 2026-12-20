/**
 * Built-in deck themes. Colors are 6-digit hex strings without '#'.
 * Every theme keeps a light- or dark-surface palette with enough contrast
 * between text and background (WCAG AA for body text on the main surface).
 */

/** @typedef {typeof THEMES[keyof typeof THEMES]} Theme */

const CJK = 'Microsoft YaHei'
const LATIN = 'Arial'

const baseFonts = { title: CJK, body: CJK, latin: LATIN }

export const THEMES = Object.freeze({
  'business-blue': {
    id: 'business-blue',
    name: '商务蓝',
    description: '稳重的深蓝主色，适合工作汇报、商业计划与提案',
    dark: false,
    fonts: baseFonts,
    colors: {
      bg: 'FFFFFF',
      surface: 'F1F5FB',
      primary: '1D4ED8',
      accent: '38BDF8',
      text: '0F172A',
      muted: '64748B',
      line: 'CBD5E1',
      onPrimary: 'FFFFFF',
      coverBand: '1E3A8A',
    },
    chartColors: ['1D4ED8', '38BDF8', '6366F1', '0EA5E9', '94A3B8', 'F59E0B'],
  },
  'minimal-ivory': {
    id: 'minimal-ivory',
    name: '简约象牙白',
    description: '米白底配炭黑字与墨绿点缀，克制干净，适合产品发布与总结',
    dark: false,
    fonts: baseFonts,
    colors: {
      bg: 'FAF8F3',
      surface: 'F0EDE4',
      primary: '0F766E',
      accent: 'D97706',
      text: '1C1917',
      muted: '78716C',
      line: 'D6D3D1',
      onPrimary: 'FFFFFF',
      coverBand: '0F766E',
    },
    chartColors: ['0F766E', 'D97706', '57534E', '0EA5E9', 'A8A29E', 'DC2626'],
  },
  'tech-navy': {
    id: 'tech-navy',
    name: '科技深蓝',
    description: '深色背景配青蓝荧光点缀，适合技术分享、发布会与产品路演',
    dark: true,
    fonts: baseFonts,
    colors: {
      bg: '0B1220',
      surface: '16213A',
      primary: '22D3EE',
      accent: '818CF8',
      text: 'E2E8F0',
      muted: '94A3B8',
      line: '334155',
      onPrimary: '04121C',
      coverBand: '0F1B33',
    },
    chartColors: ['22D3EE', '818CF8', '34D399', 'FBBF24', 'F472B6', '60A5FA'],
  },
  'academic-forest': {
    id: 'academic-forest',
    name: '学术森林绿',
    description: '墨绿配暖金，沉稳可信，适合学术答辩、课程讲授与研究汇报',
    dark: false,
    fonts: { title: 'SimSun', body: CJK, latin: 'Georgia' },
    colors: {
      bg: 'FFFFFF',
      surface: 'F0F5F1',
      primary: '1B5E20',
      accent: 'B7791F',
      text: '1A2E1A',
      muted: '5F7161',
      line: 'C8D6C8',
      onPrimary: 'FFFFFF',
      coverBand: '1B5E20',
    },
    chartColors: ['1B5E20', 'B7791F', '2E7D32', '6B8E23', '8D6E63', '0277BD'],
  },
  'warm-terracotta': {
    id: 'warm-terracotta',
    name: '暖阳陶土',
    description: '暖陶土橙配奶油底，亲和有活力，适合营销策划、团队分享与培训',
    dark: false,
    fonts: baseFonts,
    colors: {
      bg: 'FFFBF5',
      surface: 'FDEEE0',
      primary: 'C2410C',
      accent: 'EA580C',
      text: '292524',
      muted: '78716C',
      line: 'E7D5C5',
      onPrimary: 'FFFFFF',
      coverBand: '9A3412',
    },
    chartColors: ['C2410C', 'EA580C', 'FB923C', '0D9488', '78716C', 'F59E0B'],
  },
  'elegant-plum': {
    id: 'elegant-plum',
    name: '典雅绛紫',
    description: '绛紫配淡金，精致高级，适合品牌发布、文化创意与年度盛典',
    dark: false,
    fonts: baseFonts,
    colors: {
      bg: 'FCFBFD',
      surface: 'F3EEF8',
      primary: '6D28D9',
      accent: 'C084FC',
      text: '1E1B2E',
      muted: '6B6480',
      line: 'DDD3EA',
      onPrimary: 'FFFFFF',
      coverBand: '4C1D95',
    },
    chartColors: ['6D28D9', 'C084FC', 'A855F7', 'F59E0B', '6366F1', '9CA3AF'],
  },
})

export const DEFAULT_THEME = 'business-blue'
export const THEME_IDS = Object.freeze(Object.keys(THEMES))

/** @param {string} id */
export function getTheme(id) {
  return THEMES[id] ?? null
}

/** Compact catalog for the model-facing `ppt_list_themes` tool. */
export function themeCatalog() {
  return THEME_IDS.map((id) => {
    const t = THEMES[id]
    return {
      id: t.id,
      name: t.name,
      description: t.description,
      dark: t.dark,
      colors: { ...t.colors },
    }
  })
}

/** Layout catalog shared by themes/validation/skill. */
export const LAYOUTS = Object.freeze([
  { id: 'cover', name: '封面', required: ['title'], optional: ['subtitle', 'author', 'date'] },
  { id: 'agenda', name: '目录', required: ['title', 'items'], optional: [] },
  { id: 'section', name: '章节页', required: ['title'], optional: ['subtitle'] },
  { id: 'bullets', name: '要点页', required: ['title', 'bullets'], optional: ['numbered'] },
  { id: 'image-text', name: '图文页', required: ['title', 'image'], optional: ['bullets', 'caption', 'imageSide'] },
  { id: 'two-col', name: '双栏对比', required: ['title', 'left', 'right'], optional: [] },
  { id: 'chart', name: '图表页', required: ['title', 'chart'], optional: ['insight'] },
  { id: 'table', name: '表格页', required: ['title', 'columns', 'rows'], optional: ['caption'] },
  { id: 'timeline', name: '时间线/流程', required: ['title', 'steps'], optional: [] },
  { id: 'quote', name: '金句页', required: ['text'], optional: ['author'] },
  { id: 'closing', name: '结尾页', required: ['title'], optional: ['subtitle'] },
  { id: 'blank', name: '空白页', required: [], optional: [] },
])
