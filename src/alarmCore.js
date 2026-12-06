import { Capacitor, registerPlugin } from '@capacitor/core'

// Native side of the smart alarm. On the web this object stays unused; the UI
// still previews the next wake-up and the task screen for testing.
export const Alarm = Capacitor.isNativePlatform() ? registerPlugin('Alarm') : null

export const ALARM_MELODIES = [
  ['soft', 'Мягкий рассвет'],
  ['sunrise', 'Восход'],
  ['classic', 'Классический'],
  ['urgent', 'Громкий будильник'],
  ['system', 'Системный сигнал'],
  ['custom', 'Своя запись']
]
export const ALARM_WEEK = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб']
export const ALARM_WEEK_LONG = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота']
export const ALARM_VIBES = [['short', 'Короткая'], ['medium', 'Средняя'], ['long', 'Долгая'], ['heartbeat', 'Пульс']]
export const ALARM_DIFFICULTY = [['easy', 'Лёгкая'], ['medium', 'Средняя'], ['hard', 'Сложная']]

export const DEFAULT_TASKS = {
  math: false,
  difficulty: 'easy',
  count: 2,
  memory: false,
  memoryLength: 5,
  logic: false,
  typing: false,
  typingText: '',
  random: false
}

export function defaultAlarm() {
  return {
    enabled: false,
    groupId: null,
    groupName: '',
    lead: [60, 60, 60, 60, 60, 60, 60],
    days: [1, 2, 3, 4, 5],
    title: 'Доброе утро',
    text: 'Первая пара в {time}. Пора вставать!',
    melody: 'soft',
    customSound: '',
    customSoundName: '',
    volume: 70,
    ramp: true,
    vibrate: true,
    vibe: 'medium',
    duration: 45,
    repeats: 1,
    gap: 5,
    snooze: 5,
    tasks: { ...DEFAULT_TASKS },
    voice: '',
    weather: true,
    brightness: false,
    emergency: true,
    customs: [],
    lastSync: 0,
    lastSyncError: '',
    lastWake: null,
    lastWakeLabel: '',
    lastLesson: '',
    lastLessonTitle: '',
    lastDate: '',
    lastSource: ''
  }
}

const clampNum = (v, min, max, fb) => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fb
}
const bool = (v, fb = false) => (typeof v === 'boolean' ? v : fb)
const cleanTime = (v, fb = '07:00') => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || '')) ? String(v) : fb)
const cleanDays = (v, fb = [1, 2, 3, 4, 5]) => {
  const arr = Array.isArray(v) ? v : fb
  const out = [...new Set(arr.map((x) => Number(x)).filter((x) => x >= 0 && x <= 6))].sort()
  return out
}

function cleanTasks(t) {
  const d = t && typeof t === 'object' ? t : {}
  return {
    math: bool(d.math),
    difficulty: ['easy', 'medium', 'hard'].includes(d.difficulty) ? d.difficulty : 'easy',
    count: Math.round(clampNum(d.count, 1, 6, 2)),
    memory: bool(d.memory),
    memoryLength: Math.round(clampNum(d.memoryLength, 3, 9, 5)),
    logic: bool(d.logic),
    typing: bool(d.typing),
    typingText: String(d.typingText || '').slice(0, 120),
    random: bool(d.random)
  }
}

function cleanCustom(c, i) {
  const d = c && typeof c === 'object' ? c : {}
  return {
    id: String(d.id || 'c' + Date.now().toString(36) + i).replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || ('c' + i + Date.now().toString(36)),
    enabled: bool(d.enabled, true),
    time: cleanTime(d.time, '07:00'),
    days: cleanDays(d.days, [1, 2, 3, 4, 5]),
    title: String(d.title || 'Будильник').slice(0, 40),
    text: String(d.text || '').slice(0, 160),
    voice: String(d.voice || '').slice(0, 160),
    melody: ALARM_MELODIES.some(([id]) => id === d.melody) ? d.melody : 'classic',
    volume: Math.round(clampNum(d.volume, 10, 100, 70)),
    duration: Math.round(clampNum(d.duration, 10, 300, 45)),
    snooze: Math.round(clampNum(d.snooze, 0, 30, 5)),
    repeats: Math.round(clampNum(d.repeats, 0, 5, 0)),
    gap: Math.round(clampNum(d.gap, 1, 30, 5)),
    tasks: cleanTasks(d.tasks)
  }
}

export function normalizeAlarm(a) {
  const d = a && typeof a === 'object' ? a : {}
  const base = defaultAlarm()
  const lead = Array.isArray(d.lead) ? d.lead : base.lead
  return {
    ...base,
    enabled: bool(d.enabled),
    groupId: d.groupId != null && Number.isFinite(Number(d.groupId)) ? Number(d.groupId) : null,
    groupName: String(d.groupName || '').slice(0, 60),
    lead: Array.from({ length: 7 }, (_, i) => Math.round(clampNum(lead[i], 0, 240, 60))),
    days: cleanDays(d.days),
    title: String(d.title || base.title).slice(0, 40),
    text: String(d.text ?? base.text).slice(0, 160),
    melody: ALARM_MELODIES.some(([id]) => id === d.melody) ? d.melody : 'soft',
    customSound: typeof d.customSound === 'string' && /^[\w./:-]+$/.test(d.customSound) ? d.customSound : '',
    customSoundName: String(d.customSoundName || '').slice(0, 60),
    volume: Math.round(clampNum(d.volume, 0, 100, 70)),
    ramp: bool(d.ramp, true),
    vibrate: bool(d.vibrate, true),
    vibe: ALARM_VIBES.some(([id]) => id === d.vibe) ? d.vibe : 'medium',
    duration: Math.round(clampNum(d.duration, 5, 300, 45)),
    repeats: Math.round(clampNum(d.repeats, 0, 5, 1)),
    gap: Math.round(clampNum(d.gap, 1, 30, 5)),
    snooze: Math.round(clampNum(d.snooze, 0, 30, 5)),
    tasks: cleanTasks(d.tasks),
    voice: String(d.voice || '').slice(0, 160),
    weather: bool(d.weather, true),
    brightness: bool(d.brightness),
    emergency: bool(d.emergency, true),
    customs: (Array.isArray(d.customs) ? d.customs : []).slice(0, 200).map(cleanCustom),
    lastSync: Number(d.lastSync) || 0,
    lastSyncError: String(d.lastSyncError || '').slice(0, 120),
    lastWake: Number.isFinite(Number(d.lastWake)) ? Number(d.lastWake) : null,
    lastWakeLabel: String(d.lastWakeLabel || ''),
    lastLesson: String(d.lastLesson || ''),
    lastLessonTitle: String(d.lastLessonTitle || ''),
    lastDate: String(d.lastDate || ''),
    lastSource: String(d.lastSource || '')
  }
}

// ---- schedule cache -------------------------------------------------------
export const SCHED_CACHE_KEY = 'ms.schedFull.v1'

const pad = (n) => String(n).padStart(2, '0')
export const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const toMin = (s) => {
  const m = String(s || '').match(/^(\d{1,2}):(\d{2})/)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}
export const hhmm = (min) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`

export async function fetchSchedule(group, timeout = 9000) {
  const gid = group && group.id != null ? group.id : null
  if (gid == null) throw new Error('no group')
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeout)
  try {
    const urls = ['current', 'next'].map((w) =>
      `https://api.thisishyum.ru/schedule_api/tyumen/groups/${gid}/schedules?week=${w}`)
    const res = await Promise.all(urls.map((u) => fetch(u, { signal: ctrl.signal }).then((r) => (r.ok ? r.json() : []))))
    const map = new Map()
    for (const arr of res) {
      if (!Array.isArray(arr)) continue
      for (const d of arr) {
        const key = String(d && d.date || '').slice(0, 10)
        if (key) map.set(key, d)
      }
    }
    return [...map.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)))
  } finally {
    clearTimeout(timer)
  }
}

export function loadSchedCache() {
  try {
    const raw = localStorage.getItem(SCHED_CACHE_KEY)
    const d = raw ? JSON.parse(raw) : null
    return d && Array.isArray(d.days) ? d : null
  } catch { return null }
}
export function saveSchedCache(group, days) {
  try {
    localStorage.setItem(SCHED_CACHE_KEY, JSON.stringify({ at: Date.now(), group: { id: group && group.id, name: group && group.name }, days }))
  } catch {}
}

// ---- plan building --------------------------------------------------------
export function firstLesson(day) {
  const ls = (day && day.lessons) || []
  let best = null
  for (const l of ls) {
    const m = toMin(l.startTime)
    if (m == null) continue
    if (!best || m < best.min) best = { min: m, lesson: l }
  }
  return best
}

export function lessonText(ring) {
  if (!ring) return ''
  const t = ring.title || 'Доброе утро'
  const time = ring.lessonTime || ''
  // Without a lesson (test signal, personal alarm) the default template would
  // render as "Первая пара в ." — drop that clause instead of leaving a gap.
  let raw = String(ring.text || '')
  if (!time) raw = raw.replace(/Первая пара в\s*\{time\}\.\s*/i, '')
  const txt = raw
    .replace(/\{time\}/g, time)
    .replace(/\{lesson\}/g, ring.lessonTitle || '')
    .replace(/\{group\}/g, ring.group || '')
    .trim()
  return { title: t, text: txt || (time ? ('Первая пара в ' + time + '. Пора вставать!') : 'Пора вставать!') }
}

function smartRings(alarm, days, now, horizon = 21) {
  if (!alarm.enabled || !Array.isArray(days) || !days.length) return []
  const map = new Map()
  for (const d of days) {
    const key = String(d && d.date || '').slice(0, 10)
    if (key) map.set(key, d)
  }
  const out = []
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  for (let i = 0; i < horizon; i++) {
    const date = new Date(start.getTime() + i * 86400000)
    const key = dayKey(date)
    const day = map.get(key)
    if (!day) continue
    const wd = date.getDay()
    if (!alarm.days.includes(wd)) continue
    const f = firstLesson(day)
    if (!f) continue
    const wake = f.min - (alarm.lead[wd] ?? 60)
    const at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), Math.floor(wake / 60), ((wake % 60) + 60) % 60, 0, 0).getTime()
    // Keep recent rings in the plan for a few minutes: the wake-up screen and
    // the web fallback need to find a ring that has just started, and native
    // scheduling simply ignores anything already in the past.
    if (at <= now - 5 * 60000) continue
    const baseId = 'smart-' + key
    for (let r = 0; r <= alarm.repeats; r++) {
      const ringAt = at + r * alarm.gap * 60000
      out.push({
        id: r ? baseId + '-r' + r : baseId,
        baseId,
        smart: true,
        at: ringAt,
        wall: hhmm((((wake + r * alarm.gap) % 1440) + 1440) % 1440),
        wallDate: dayKey(new Date(ringAt)),
        title: alarm.title,
        text: alarm.text,
        melody: alarm.melody,
        sound: alarm.melody === 'custom' ? (alarm.customSound || '') : '',
        volume: alarm.volume,
        ramp: alarm.ramp,
        vibrate: alarm.vibrate,
        vibe: alarm.vibe,
        duration: alarm.duration,
        snooze: alarm.snooze,
        voice: alarm.voice,
        weather: alarm.weather,
        brightness: alarm.brightness,
        emergency: alarm.emergency,
        tasks: alarm.tasks,
        lessonTime: hhmm(f.min),
        lessonTitle: f.lesson && f.lesson.title || '',
        group: alarm.groupName || '',
        date: key,
        dateLabel: date.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }),
        chainIndex: r
      })
    }
  }
  return out
}

function customRings(alarm, now, horizon = 21) {
  const out = []
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  for (const c of alarm.customs || []) {
    if (!c.enabled) continue
    const [h, m] = c.time.split(':').map(Number)
    for (let i = 0; i < horizon; i++) {
      const date = new Date(start.getTime() + i * 86400000)
      if (!c.days.includes(date.getDay())) continue
      const at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), h, m, 0, 0).getTime()
      if (at <= now - 5 * 60000) continue
      const baseId = 'custom-' + c.id + '-' + dayKey(date)
      for (let r = 0; r <= (c.repeats || 0); r++) {
        out.push({
          id: r ? baseId + '-r' + r : baseId,
          baseId,
          smart: false,
          customId: c.id,
          at: at + r * (c.gap || 5) * 60000,
          wall: hhmm((h * 60 + m + r * (c.gap || 5)) % 1440),
          wallDate: dayKey(new Date(at + r * (c.gap || 5) * 60000)),
          title: c.title,
          text: c.text || 'Пора вставать',
          melody: c.melody,
          sound: c.melody === 'custom' ? (alarm.customSound || '') : '',
          volume: c.volume,
          ramp: alarm.ramp,
          vibrate: alarm.vibrate,
          vibe: alarm.vibe,
          duration: c.duration,
          snooze: c.snooze,
          voice: c.voice || alarm.voice,
          weather: alarm.weather,
          brightness: alarm.brightness,
          emergency: alarm.emergency,
          tasks: c.tasks,
          group: alarm.groupName || '',
          date: dayKey(date),
          dateLabel: date.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }),
          chainIndex: r
        })
      }
    }
  }
  return out
}

export function buildPlan(alarm, days, now = Date.now()) {
  const smart = smartRings(alarm, days, now)
  const custom = customRings(alarm, now)
  // Android allows a few hundred pending exact alarms per app. Keep the nearest
  // 400 so a long repeat chain plus many personal alarms are both preserved;
  // the previous 120-entry cap silently dropped all custom alarms whenever the
  // smart alarm had several follow-up rings.
  const rings = [...smart, ...custom].sort((a, b) => a.at - b.at).slice(0, 400)
  const next = rings.find((r) => r.at > now) || null
  const first = smart.find((r) => r.chainIndex === 0 && r.at > now) || smart[0] || null
  return { rings, next, first }
}

export function fmtLeft(ms) {
  const min = Math.max(0, Math.round(ms / 60000))
  if (min < 60) return min + ' мин'
  const h = Math.floor(min / 60)
  const m = min % 60
  if (h < 24) return h + ' ч ' + (m ? m + ' мин' : '')
  const d = Math.floor(h / 24)
  return d + ' д ' + (h % 24 ? (h % 24) + ' ч' : '')
}

export function fmtTime(ts) {
  const d = new Date(ts)
  return pad(d.getHours()) + ':' + pad(d.getMinutes())
}
