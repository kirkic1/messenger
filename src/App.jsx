import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { finalizeEvent, generateSecretKey, getPublicKey, nip19 } from 'nostr-tools'
import { decrypt as nip04Decrypt, encrypt as nip04Encrypt } from 'nostr-tools/nip04'
import Icon from './Icons'
import { pool, publish, publishFirst, activeRelays } from './nostr'
import { Chess } from 'chess.js'
import ChessBoard from './ChessBoard'
import { TicTacToe, Words, Sudoku, tttWinner } from './MiniGames'
import Music from './Music'
import Watch from './watch/Watch'
import { analyze, whiteShare } from './chessEval'
import { b64u, b64uDec, genGroupKey, importKey, open, randomId, seal } from './crypto'
import { clear, load, save } from './store'
import { compressImage, humanSize, mediaUrl, mirrorToPhone, prime, renderAnnotated, renderEdited, setPhoneStorage, storeBlob, uploadEncrypted } from './media'
import { registerPush, registerFcmToken, sendPush, pushStatus, unsubscribePush, nip98Header, WORKER } from './push'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { App as CapApp } from '@capacitor/app'
import { Alarm, ALARM_DIFFICULTY, ALARM_MELODIES, ALARM_VIBES, ALARM_WEEK, ALARM_WEEK_LONG, buildPlan, dayKey, DEFAULT_TASKS, defaultAlarm, fetchSchedule, fmtLeft, fmtTime as fmtClock, hhmm, lessonText, loadSchedCache, normalizeAlarm, saveSchedCache } from './alarmCore'
import { AlarmRing } from './Alarm.jsx'

const Perms = registerPlugin('Perms')
const NativeGallery = registerPlugin('Gallery')
const HomeWidget = registerPlugin('Widget')
const Notif = registerPlugin('Notif')

const STICKERS = ['😀', '😂', '🥰', '😎', '🤔', '😴', '🤯', '😭', '😡', '🥳', '🔥', '❤️', '👍', '👎', '🎉', '🐱', '🐶', '🦊', '🐻', '🍕', '☕', '⚽', '🎮', '💯', '🤝', '🙏', '💪', '✨', '💩', '🤡']

// Open schedule API for ТКПСТ (Tyumen). Public, CORS-enabled.
const SCHED_API = 'https://api.thisishyum.ru/schedule_api/tyumen'
const SCHED_DEFAULT_GROUP = { id: 189, name: 'ЭМС-26-3', campus: 'Луначарского 1 курс' }
// Local cache so the schedule shows instantly and only refreshes when it changes.
const lsGetJSON = (k) => { try { return JSON.parse(localStorage.getItem(k)) } catch { return null } }
const lsSetJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch {} }
const SCHED_NOTIF_KEY = 'ms.schedNotif'
const schedNotifEnabled = () => { try { return localStorage.getItem(SCHED_NOTIF_KEY) === '1' } catch { return false } }

// Stories live 24 hours, like Telegram. Media and captions are stored as a
// normal encrypted message attachment and delivered to DM contacts.
const STORY_TTL = 24 * 3600 * 1000
const STORY_BGS = [
  'linear-gradient(135deg,#3b82f6,#8b5cf6)',
  'linear-gradient(135deg,#f97316,#ef4444)',
  'linear-gradient(135deg,#10b981,#0ea5e9)',
  'linear-gradient(135deg,#111827,#374151)',
  'linear-gradient(135deg,#ec4899,#8b5cf6)',
  'linear-gradient(135deg,#facc15,#f97316)'
]
const storyTime = (ts) => {
  const d = new Date(Number(ts) || Date.now())
  const same = d.toDateString() === new Date().toDateString()
  const hm = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
  if (same) return hm
  const yd = new Date(Date.now() - 86400000)
  return (d.toDateString() === yd.toDateString() ? 'вчера, ' : d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' }) + ', ') + hm
}

// Release notes shown in Settings → Журнал обновлений. The app also tries to
// load /changelog.json, so future releases can update this without a rebuild.
const CHANGELOG = [
  {
    v: '1.0.266', d: '6 декабря 2026',
    items: [
      'Чат стал заметно отзывчивее: набор текста больше не перерисовывает всю историю сообщений',
      'Прокрутка длинных переписок идёт плавнее — долгих зависаний стало в несколько раз меньше',
      'Открытие чата с сотнями сообщений ускорено, а память расходуется экономнее',
      'Плеер HLS (музыка из SoundCloud и видеопотоки) подгружается только при запуске, поэтому приложение стартует легче'
    ]
  },
  {
    v: '1.0.265', d: '6 декабря 2026',
    items: [
      'Ответ на историю теперь помечается в чате карточкой «История» с текстом истории и открывается по нажатию',
      'Текстовые истории тоже получают пометку ответа — раньше ответ выглядел как обычное сообщение'
    ]
  },
  {
    v: '1.0.264', d: '6 декабря 2026',
    items: [
      'Создание комнаты: кнопка «Создать» больше не прячется под клавиатурой — она есть и в шапке окна',
      'Нижние вкладки стали крупнее и прокручиваются на узких экранах, активная вкладка сама встаёт по центру',
      'Баннер обновления можно закрыть, и он не вернётся до следующей версии; сам баннер больше не появляется после установки свежей сборки'
    ]
  },
  {
    v: '1.0.263', d: '6 декабря 2026',
    items: [
      'Watch Party: вкладка «Вместе» — комнаты, приглашения, роли и пароли',
      'Совместное видео из YouTube, VK, RUTUBE, Vimeo, Twitch, прямых ссылок, HLS и своих файлов',
      'Синхронизация паузы, перемотки, скорости, очереди и автоперехода; голосование за следующее видео',
      'Чат комнаты с ответами, реакциями и модерацией; голосовой чат по WebRTC',
      'Встроенный браузер, поднятая рука, опросы и настройки доступа'
    ]
  },
  {
    v: '1.0.262', d: '6 декабря 2026',
    items: [
      'Кнопка «Скачать» для обновления прямо в настройках, без поиска баннера',
      'Проверка обновления подсказывает, куда нажать'
    ]
  },
  {
    v: '1.0.261', d: '6 декабря 2026',
    items: [
      'Истории как в Telegram: кружки контактов над чатами, фото, видео или текст',
      'Просмотр историй с полосами прогресса, паузой и ответом; свои истории можно удалить',
      'История живёт 24 часа и доставляется контактам по зашифрованному каналу, счётчик просмотров'
    ]
  },
  {
    v: '1.0.260', d: '6 декабря 2026',
    items: [
      'Тестовый сигнал без расписания больше не показывает «Первая пара в .» — остаётся понятный текст',
      'Свои будильники используют нейтральный текст «Пора вставать», а не текст умного будильника'
    ]
  },
  {
    v: '1.0.259', d: '6 декабря 2026',
    items: [
      'Судоку: «Решено!» показывается только при верном решении, при ошибках — «Есть ошибки»',
      'Будильник: своя запись звучит только у мелодии «Своя запись» и больше не перекрывает другие сигналы',
      'Будильник: личные будильники сохраняются в плане, даже если у умного есть повторные сигналы',
      'Будильник: текст в шторке раскрывает время пары, предмет и группу вместо шаблона {time}',
      'Аудит интерфейса и серверных вызовов: проверены настройки, игры, чаты, расписание, музыка и данные'
    ]
  },
  {
    v: '1.0.258', d: '6 декабря 2026',
    items: [
      'Умный будильник в настройках: статус, время следующего пробуждения, первая пара и обратный отсчёт',
      'Автоматический расчёт по расписанию: интервал до первой пары можно задать отдельно для каждого дня недели',
      'Пересчёт при изменениях расписания и уведомление, если время пробуждения перенеслось',
      'Офлайн-режим: без интернета работает последнее сохранённое расписание',
      'Точные будильники Android: закрытое приложение, заблокированный экран, восстановление после перезагрузки',
      'Мелодия, своя запись, громкость с постепенным увеличением, вибрация четырёх видов, длительность и повторные сигналы',
      'Отложить пробуждение, серия сигналов и экстренное отключение удержанием кнопки',
      'Задания на отключение: математика трёх сложностей, память, логика и печать текста',
      'Свои будильники: несколько штук, вкл/выкл, изменение, копирование и удаление',
      'Погода, дата и время на экране пробуждения, режим постепенной яркости',
      'В дни без занятий умный будильник не срабатывает'
    ]
  },
  {
    v: '1.0.257', d: '6 декабря 2026',
    items: [
      'Редактор тем: ввод цвета в HEX, RGB и HSL, градиентный фон с наклоном',
      'Экспорт темы в буфер и импорт темы из JSON',
      'Авто-тема по закату: восход и закат считаются по геолокации, без неё — по Тюмени',
      'Четыре шрифта и три толщины текста сообщений',
      'Свой emoji-статус рядом с именем в профиле',
      'Превью сообщений в списке чатов можно выключить',
      'Эффект при отправке: по эмодзи, без эффекта, кукуруза, праздник, сердечки, звёзды',
      'Обои для отдельного чата, отдельная тема для каждого чата',
      'Живые (анимированные) обои чата',
      'Фон профиля: 6 градиентных обложек',
      'Анимированные аватары — пульсирующая рамка в цвет акцента',
      'Больше реакций в меню сообщения — 10 эмодзи',
      'Экспорт и импорт всего оформления одним JSON'
    ]
  },
  {
    v: '1.0.254', d: '6 декабря 2026',
    items: [
      'Настройки как в Telegram: отдельные экраны по категориям вместо одной длинной страницы',
      '25 тем оформления: Ночь, День, AMOLED, Тинт, Закат, Океан, Лес, Неон, Киберпанк, Ретро, Космос, Стекло, Пастель и другие',
      'Авто-тема: день и ночь переключаются по заданному времени',
      'Конструктор своих тем: фон, цвет текста, свечение, живой предпросмотр',
      'Свой цвет акцента, размер текста и форма пузырей сообщений',
      'Геометрия сообщений: скругление, ширина и расстояние между пузырями',
      'Новые обои чата: градиенты, узоры и загрузка собственного фото',
      'Свечение фона можно выключить, рядом — сброс оформления',
      'Старый дизайн «Ночь» остаётся по умолчанию'
    ]
  },
  {
    v: '1.0.253', d: '6 декабря 2026',
    items: [
      'Журнал обновлений в настройках',
      'Мелкие исправления интерфейса и стабильности'
    ]
  },
  {
    v: '1.0.252', d: '6 декабря 2026',
    items: [
      'Расписание в шторке: тихая плашка на заблокированном экране, по умолчанию выключена',
      'Работа без VPN: повтор отправки сообщений и ходов игр, защита от зависания фото',
      'ИИ повторяет запрос при обрыве сети',
      'Звонки: STUN-серверы, доступные в РФ без VPN'
    ]
  },
  {
    v: '1.0.251', d: '5 декабря 2026',
    items: [
      'Обновление APK: проверка размера и целостности файла, повтор загрузки',
      'Нижняя плашка больше не перекрывает поле ввода, плеер и навигацию',
      'Настоящая иконка CornGram на странице скачивания',
      'Обложка трека в уведомлении плеера'
    ]
  },
  {
    v: '1.0.250', d: 'декабрь 2026',
    items: [
      'Расширенные уведомления: ответ и «прочитано» из шторки, входящий звонок с кнопками',
      'Аватарки видны в поиске по @username и в личном чате',
      'Тест пуша и звонка в настройках'
    ]
  },
  {
    v: '1.0.249', d: 'декабрь 2026',
    items: [
      'Игры: двусторонняя сверка ходов при открытии и возврате в приложение',
      'Периодическая сверка ходов, чтобы партия не теряла состояние'
    ]
  },
  {
    v: '1.0.248', d: 'декабрь 2026',
    items: [
      'Исправления аватарок и ссылок',
      'Устойчивость уведомлений при холодном старте'
    ]
  }
]

// Builds the text of the persistent shade notification. Kept outside React so
// both the schedule tab and the startup effect use exactly the same wording.
function buildScheduleNotif(groupName, data, vkChanges) {
  const toMin = (s) => { const [h, m] = String(s || '').split(':').map(Number); return Number.isFinite(h) ? h * 60 + (m || 0) : null }
  const today = new Date().toDateString()
  const day = (data || []).find((d) => new Date(d.date).toDateString() === today) || { date: new Date().toISOString(), lessons: [] }
  const d = new Date(day.date)
  const wd = d.toLocaleDateString('ru-RU', { weekday: 'long' }).toLowerCase()
  const lessons = [...(day.lessons || [])].sort((a, b) => (a.order || 0) - (b.order || 0))
  const rows = lessons.slice(0, 40).map((l) => {
    const time = l.startTime ? l.startTime.slice(0, 5) + '–' + (l.endTime || '').slice(0, 5) : ''
    const sub = [time, l.teacher, l.cabinet ? 'каб. ' + l.cabinet : ''].filter(Boolean).join(' · ')
    return { n: String(l.order || ''), t: l.title || '—', s: sub, start: toMin(l.startTime) ?? -1, end: toMin(l.endTime) ?? -1 }
  })
  const norm = (s) => String(s || '').toUpperCase().replace(/[^A-ZА-Я0-9]/g, '')
  const a = norm(groupName)
  const chg = (vkChanges || []).filter((e) => {
    const b = norm(e.group)
    return a && b && (a === b || a.startsWith(b) || b.startsWith(a))
  }).filter((e) => e.weekday && wd.startsWith(String(e.weekday).toLowerCase()))
    .map((e) => `${e.pair || ''} ${e.subject || ''}${e.cabinet ? ' · каб. ' + e.cabinet : ''}${e.note ? ' · ' + e.note : ''}`.replace(/\s+/g, ' ').trim())
    .filter(Boolean)

  const nowMin = new Date().getHours() * 60 + new Date().getMinutes()
  const endOf = (r) => (r.end >= 0 ? r.end : r.start + 90)
  const cur = rows.find((r) => r.start >= 0 && nowMin >= r.start && nowMin < endOf(r))
  const next = rows.find((r) => r.start > nowMin)
  const pick = cur || next
  const timeOnly = pick ? (pick.s.split(' · ')[0] || '') : ''
  const text = !rows.length
    ? 'На сегодня пар нет'
    : pick
      ? `${cur ? 'Сейчас' : 'Далее'} ${timeOnly}${timeOnly ? ': ' : ''}${pick.t}`.replace(/\s+/g, ' ').trim()
      : 'Пары на сегодня закончились'

  const dateLabel = d.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })
  let big = dateLabel.charAt(0).toUpperCase() + dateLabel.slice(1)
  big += '\n' + (rows.length ? rows.map((r) => [r.n ? r.n + '.' : '', r.t, r.s].filter(Boolean).join(' ')).join('\n') : 'На сегодня пар нет')
  if (chg.length) big += '\n\n🔔 Изменения:\n' + chg.join('\n')
  return { title: 'Расписание · ' + (groupName || ''), text, big }
}
// Creator account (gets the extra "Создатель" tools).
const CREATOR = 'e8c83e19b47d9b2babb81cbfb5e1bedd89777f624b1de6f6e915ce22c5fb6521'
// The free Workers plan caps requests per day. When the queue answers 429/503,
// pause polling for a while instead of burning the rest of the budget.
let workerHoldUntil = 0
const workerHeld = () => Date.now() < workerHoldUntil
const workerNote = (res) => { try { if (res && (res.status === 429 || res.status >= 500)) workerHoldUntil = Date.now() + 5 * 60 * 1000 } catch {} }

const TRANS_LANGS = [
  ['ru', 'Русский'], ['en', 'English'], ['de', 'Deutsch'], ['es', 'Español'],
  ['fr', 'Français'], ['it', 'Italiano'], ['tr', 'Türkçe'], ['uk', 'Українська'],
  ['kk', 'Қазақша'], ['zh-CN', '中文'], ['ar', 'العربية'], ['ja', '日本語']
]
const LANG_NAMES = {
  ru: 'русского', en: 'английского', de: 'немецкого', es: 'испанского', fr: 'французского',
  it: 'итальянского', tr: 'турецкого', uk: 'украинского', kk: 'казахского',
  'zh-CN': 'китайского', zh: 'китайского', ar: 'арабского', ja: 'японского', ko: 'корейского',
  pl: 'польского', pt: 'португальского', nl: 'нидерландского', sv: 'шведского'
}

const WALLPAPERS = [
  { id: 'default', name: 'Узор' },
  { id: 'plain', name: 'Тёмный' },
  { id: 'blue', name: 'Синий' },
  { id: 'purple', name: 'Фиолет' },
  { id: 'green', name: 'Зелёный' },
  { id: 'sunset', name: 'Закат' },
  { id: 'dots', name: 'Точки' },
  { id: 'grid', name: 'Сетка' },
  { id: 'aurora', name: 'Аврора' },
  { id: 'peach', name: 'Персик' },
  { id: 'mint', name: 'Мята' },
  { id: 'midnight', name: 'Полночь' },
  { id: 'waves', name: 'Волны' },
  { id: 'bubbles', name: 'Пузыри' },
  { id: 'custom', name: 'Своё фото' }
]

const ACCENTS = [
  { id: 'blue', a: '#3b82f6', b: '#8b5cf6' },
  { id: 'green', a: '#10b981', b: '#22c55e' },
  { id: 'orange', a: '#f59e0b', b: '#ef4444' },
  { id: 'pink', a: '#ec4899', b: '#a855f7' },
  { id: 'teal', a: '#06b6d4', b: '#3b82f6' },
  { id: 'red', a: '#ef4444', b: '#f97316' },
  { id: 'violet', a: '#8b5cf6', b: '#6366f1' },
  { id: 'mono', a: '#64748b', b: '#94a3b8' }
]

// Theme presets, like Telegram's day/night/AMOLED cards. Accent and wallpaper
// stay separate so any theme can be combined with any accent. "Ночь" is the
// original CornGram look and stays the default.
// kind: 'css' themes are painted by styles.css, 'tok' themes are generated from
// a handful of base colours so the list can grow without endless CSS.
const THEMES = [
  { id: 'dark', name: 'Ночь', sub: 'Как раньше' },
  { id: 'light', name: 'День', sub: 'Светлая' },
  { id: 'amoled', name: 'AMOLED', sub: 'Чёрная' },
  { id: 'tinted', name: 'Тинт', sub: 'Глубокий синий' },
  { id: 'sunset', name: 'Закат', sub: 'Тёплое свечение' },
  { id: 'ocean', name: 'Океан', sub: 'Бирюза' },
  { id: 'forest', name: 'Лес', sub: 'Зелёный' },
  { id: 'neon', name: 'Неон', sub: 'Фиолетовый' },
  { id: 'blue', name: 'Синяя', sub: 'Морская', kind: 'tok', bg: '#071a33', ink: '#eaf2ff', glow1: '#1e5aa8', glow2: '#2f8fd8', accent: 'blue' },
  { id: 'cyan', name: 'Голубая', sub: 'Свежая', kind: 'tok', bg: '#04202a', ink: '#e8fbff', glow1: '#0a6e82', glow2: '#38c6e8', accent: 'teal' },
  { id: 'violet', name: 'Фиолетовая', sub: 'Глубокая', kind: 'tok', bg: '#120a24', ink: '#f3edff', glow1: '#5b2fae', glow2: '#a855f7', accent: 'violet' },
  { id: 'pink', name: 'Розовая', sub: 'Нежная', kind: 'tok', bg: '#210a18', ink: '#fff0f8', glow1: '#a8216a', glow2: '#ec4899', accent: 'pink' },
  { id: 'red', name: 'Красная', sub: 'Дерзкая', kind: 'tok', bg: '#200a0c', ink: '#fff0f0', glow1: '#a02028', glow2: '#ef4444', accent: 'red' },
  { id: 'green', name: 'Зелёная', sub: 'Лесная', kind: 'tok', bg: '#06170f', ink: '#eafff2', glow1: '#19764a', glow2: '#22c55e', accent: 'green' },
  { id: 'orange', name: 'Оранжевая', sub: 'Тёплая', kind: 'tok', bg: '#1d0f04', ink: '#fff5e8', glow1: '#a35a12', glow2: '#f59e0b', accent: 'orange' },
  { id: 'yellow', name: 'Жёлтая', sub: 'Золотая', kind: 'tok', bg: '#1a1505', ink: '#fffbe8', glow1: '#8f7a12', glow2: '#eab308', accent: 'orange' },
  { id: 'mono', name: 'Монохром', sub: 'Строгая', kind: 'tok', bg: '#121417', ink: '#eceef1', glow1: '#3a3f47', glow2: '#6b7280', accent: 'mono' },
  { id: 'minimal', name: 'Минимализм', sub: 'Без свечения', kind: 'tok', bg: '#0f1113', ink: '#f4f5f6', glow1: '#1c1f22', glow2: '#2a2e33', accent: 'mono', noGlow: true },
  { id: 'cyber', name: 'Киберпанк', sub: 'Неон-город', kind: 'tok', bg: '#05130f', ink: '#eafffb', glow1: '#00b37e', glow2: '#d61fb0', accent: 'teal' },
  { id: 'retro', name: 'Ретро', sub: 'Тёплый винтаж', kind: 'tok', bg: '#1a1206', ink: '#ffefd6', glow1: '#c46a1a', glow2: '#f2b705', accent: 'orange' },
  { id: 'space', name: 'Космическая', sub: 'Глубокий космос', kind: 'tok', bg: '#050816', ink: '#eef2ff', glow1: '#2a3cff', glow2: '#9b4dff', accent: 'violet' },
  { id: 'glass', name: 'Стеклянная', sub: 'Мягкое свечение', kind: 'tok', bg: '#0b1420', ink: '#f2f8ff', glow1: '#3a7bd5', glow2: '#9b6cff', accent: 'blue' },
  { id: 'pastel', name: 'Пастельная', sub: 'Светлая', kind: 'tok', mode: 'light', bg: '#eef2fb', ink: '#1b2436', glow1: '#a7c7ff', glow2: '#ffc9e3', accent: 'violet' },
  { id: 'auto', name: 'Авто', sub: 'День и ночь по времени', kind: 'auto' },
  { id: 'system', name: 'Системная', sub: 'Как на телефоне' }
]
const THEME_BY_ID = Object.fromEntries(THEMES.map((t) => [t.id, t]))

const FONT_SCALES = [['small', 'Мелкий'], ['normal', 'Обычный'], ['large', 'Крупный']]
const FONT_FAMILIES = [['system', 'Системный'], ['rounded', 'Скруглённый'], ['serif', 'С засечками'], ['mono', 'Моно']]
const MSG_WEIGHTS = [['normal', 'Обычная'], ['medium', 'Средняя'], ['bold', 'Жирная']]
const SEND_EFFECTS = [['auto', 'По эмодзи'], ['none', 'Без эффекта'], ['corn', 'Кукуруза'], ['party', 'Праздник'], ['love', 'Сердечки'], ['stars', 'Звёзды']]
const EMOJI_STATUSES = ['', '😀', '🔥', '🌽', '❤️', '💯', '🎮', '🎧', '📚', '😎']
const CHAT_THEMES = [['', 'Как в настройках'], ['dark', 'Ночь'], ['light', 'День'], ['amoled', 'AMOLED'], ['sunset', 'Закат'], ['ocean', 'Океан'], ['neon', 'Неон']]
const PROFILE_COVERS = [
  ['', 'Стандарт', ''],
  ['sunset', 'Закат', 'linear-gradient(135deg, #ff8a3d, #ff3d77 55%, #7b2ff7)'],
  ['ocean', 'Океан', 'linear-gradient(135deg, #0ea5e9, #2563eb 55%, #0f766e)'],
  ['forest', 'Лес', 'linear-gradient(135deg, #22c55e, #0d9488 55%, #065f46)'],
  ['violet', 'Фиолет', 'linear-gradient(135deg, #a855f7, #6366f1 55%, #312e81)'],
  ['candy', 'Карамель', 'linear-gradient(135deg, #f472b6, #fb7185 55%, #f59e0b)'],
  ['night', 'Ночь', 'linear-gradient(135deg, #1d4ed8, #0f172a 60%, #312e81)']
]
const BUBBLE_STYLES = [['classic', 'Классический'], ['flat', 'Плоский'], ['round', 'Крупные']]
const BUBBLE_RADIUS = { classic: 16, flat: 7, round: 21 }

// Settings categories shown on the main settings screen. Each opens its own
// sub-screen; existing groups are tagged with data-section to match these ids.
const SETTINGS_SECTIONS = [
  { id: 'account', name: 'Аккаунт', icon: 'user', sub: 'Имя, почта, вход' },
  { id: 'appearance', name: 'Внешний вид', icon: 'palette', sub: 'Темы, обои, шрифт' },
  { id: 'alarm', name: 'Умный будильник', icon: 'alarm', sub: 'Расписание, сигналы, задания' },
  { id: 'notifications', name: 'Уведомления', icon: 'bell', sub: 'Звук и шторка' },
  { id: 'chats', name: 'Чаты и сообщения', icon: 'chat', sub: 'Расшифровка и перевод' },
  { id: 'security', name: 'Приватность и безопасность', icon: 'shield', sub: 'Код, пароль, сеансы' },
  { id: 'data', name: 'Данные и медиа', icon: 'cloud', sub: 'Кеш и бэкапы' },
  { id: 'more', name: 'Дополнительно', icon: 'settings', sub: 'Обновления и создатель' }
]

const lightenHex = (hex, p = 0.2) => {
  const h = String(hex || '').replace('#', '')
  const n = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
  if (!/^[0-9a-f]{6}$/i.test(n)) return hex
  return '#' + [0, 2, 4].map((i) => {
    const v = parseInt(n.slice(i, i + 2), 16)
    return Math.round(v + (255 - v) * p).toString(16).padStart(2, '0')
  }).join('')
}

// Small colour helpers for generated themes. They keep the palette consistent:
// every surface is derived from just the background, text and two glow colours.
const hexToRgbArr = (hex) => {
  const h = String(hex || '').replace('#', '')
  const n = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
  if (!/^[0-9a-f]{6}$/i.test(n)) return null
  return [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16))
}
const mixHex = (a, b, k) => {
  const A = hexToRgbArr(a)
  const B = hexToRgbArr(b)
  if (!A || !B) return a
  return '#' + A.map((v, i) => Math.max(0, Math.min(255, Math.round(v + (B[i] - v) * k))).toString(16).padStart(2, '0')).join('')
}
const rgbaHex = (hex, a) => {
  const c = hexToRgbArr(hex)
  return c ? `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})` : hex
}
const rgbToHex = (r, g, b) => '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(Number(v) || 0))).toString(16).padStart(2, '0')).join('')
const hexToHsl = (hex) => {
  const c = hexToRgbArr(hex)
  if (!c) return null
  const [r0, g0, b0] = c.map((v) => v / 255)
  const max = Math.max(r0, g0, b0)
  const min = Math.min(r0, g0, b0)
  const l = (max + min) / 2
  const d = max - min
  let h = 0
  let s = 0
  if (d) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    if (max === r0) h = (g0 - b0) / d + (g0 < b0 ? 6 : 0)
    else if (max === g0) h = (b0 - r0) / d + 2
    else h = (r0 - g0) / d + 4
    h *= 60
  }
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) }
}
const hslToHex = (h, s, l) => {
  const H = ((Number(h) || 0) % 360 + 360) % 360 / 360
  const S = Math.max(0, Math.min(100, Number(s) || 0)) / 100
  const L = Math.max(0, Math.min(100, Number(l) || 0)) / 100
  const q = L < 0.5 ? L * (1 + S) : L + S - L * S
  const p = 2 * L - q
  const f = (t) => {
    let x = t
    if (x < 0) x += 1
    if (x > 1) x -= 1
    if (x < 1 / 6) return p + (q - p) * 6 * x
    if (x < 1 / 2) return q
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6
    return p
  }
  return rgbToHex(f(H + 1 / 3) * 255, f(H) * 255, f(H - 1 / 3) * 255)
}

// Sunrise/sunset for auto-theme. Compact version of the SunCalc formulas; bad
// latitude (polar day/night) or invalid coordinates return null.
const RAD = Math.PI / 180
const DAY_MS = 86400000
const J1970 = 2440588
const J2000 = 2451545
const OBLIQUITY = RAD * 23.4397
const solarFromJulian = (j) => (j + 0.5 - J1970) * DAY_MS
const solarToDays = (ms) => ms / DAY_MS - 0.5 + J1970 - J2000
const solarDeclination = (L) => Math.asin(Math.sin(OBLIQUITY) * Math.sin(L))
const solarMeanAnomaly = (d) => RAD * (357.5291 + 0.98560028 * d)
const solarEcliptic = (M) => {
  const C = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M))
  return M + C + RAD * 102.9372 + Math.PI
}
const solarTransit = (ds, M, L) => J2000 + ds + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L)
const solarJ = (h, lw, phi, dec, n, M, L) => {
  const w = Math.acos((Math.sin(h) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec)))
  if (!Number.isFinite(w)) return null
  const a = 0.0009 + (w + lw) / (2 * Math.PI) + n
  return solarTransit(a, M, L)
}
const sunTimes = (date, lat, lon) => {
  const la = Number(lat)
  const lo = Number(lon)
  if (!Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 66) return null
  const lw = RAD * -lo
  const phi = RAD * la
  const d = solarToDays(date.valueOf())
  const n = Math.round(d - 0.0009 - lw / (2 * Math.PI))
  const ds = 0.0009 + lw / (2 * Math.PI) + n
  const M = solarMeanAnomaly(ds)
  const L = solarEcliptic(M)
  const dec = solarDeclination(L)
  const noon = solarTransit(ds, M, L)
  const setJ = solarJ(-0.833 * RAD, lw, phi, dec, n, M, L)
  if (setJ == null) return null
  const riseJ = noon - (setJ - noon)
  const toMin = (j) => {
    const dt = new Date(solarFromJulian(j))
    return dt.getHours() * 60 + dt.getMinutes()
  }
  return { sunrise: toMin(riseJ), sunset: toMin(setJ), noon: toMin(noon) }
}

// Colours that generated themes override. Kept in one place so switching back to
// a CSS-drawn theme can cleanly remove every inline value.
const THEME_VARS = [
  '--bg', '--bg2', '--panel', '--panel2', '--panel3', '--line', '--text', '--muted',
  '--bubble-in', '--page-bg', '--app-bg', '--app-border', '--top-bg', '--composer-bg',
  '--tab-bg', '--chat-bg', '--hairline', '--surface-hi', '--top-shadow', '--glow',
  '--green', '--danger', '--warn'
]

function themePalette(t) {
  const light = t.mode === 'light'
  const bg = t.bg || '#0e1621'
  const bg2 = t.gradient && hexToRgbArr(t.bg2) ? t.bg2 : null
  const ink = t.ink || '#eef4ff'
  const g1 = t.glow1 || '#3b82f6'
  const g2 = t.glow2 || '#8b5cf6'
  const angle = Number.isFinite(Number(t.angle)) ? Number(t.angle) : 165
  const baseBg = bg2
    ? `linear-gradient(${angle}deg, ${bg} 0%, ${bg2} 100%)`
    : `linear-gradient(${angle}deg, ${mixHex(bg, '#ffffff', light ? 0.10 : 0.06)} 0%, ${bg} 55%, ${mixHex(bg, '#000000', light ? 0 : 0.10)} 100%)`
  const panel = mixHex(bg, bg2 || '#ffffff', light ? 0.55 : 0.07)
  const panel2 = mixHex(bg, bg2 || '#ffffff', light ? 0.38 : 0.12)
  const panel3 = mixHex(bg, bg2 || '#ffffff', light ? 0.22 : 0.18)
  const line = light ? mixHex(bg, '#000000', 0.10) : mixHex(bg, '#000000', 0.30)
  const pageBg = light ? mixHex(bg, '#ffffff', 0.35) : mixHex(bg, '#000000', 0.28)
  const topBg = rgbaHex(panel, 0.95)
  const composerBg = rgbaHex(panel, 0.96)
  const tabBg = rgbaHex(pageBg, 0.95)
  const chatBg = rgbaHex(bg, light ? 0.72 : 0.55)
  return {
    light,
    bg,
    vars: {
      '--bg': bg,
      '--bg2': bg2 || mixHex(bg, ink, 0.06),
      '--panel': panel,
      '--panel2': panel2,
      '--panel3': panel3,
      '--line': line,
      '--text': ink,
      '--muted': mixHex(ink, bg, 0.55),
      '--bubble-in': mixHex(bg, bg2 || '#ffffff', light ? 0.55 : 0.10),
      '--page-bg': pageBg,
      '--app-border': mixHex(bg, ink, 0.14),
      '--top-bg': topBg,
      '--composer-bg': composerBg,
      '--tab-bg': tabBg,
      '--chat-bg': chatBg,
      '--hairline': light ? 'rgba(17, 26, 36, .08)' : 'rgba(255, 255, 255, .06)',
      '--surface-hi': light ? 'rgba(17, 26, 36, .06)' : 'rgba(255, 255, 255, .06)',
      '--top-shadow': light ? '0 4px 18px rgba(15, 23, 42, .10)' : '0 6px 22px rgba(0, 0, 0, .28)',
      '--green': '#4dcd5e',
      '--danger': '#ef5350',
      '--warn': '#f0a52b',
      '--app-bg': t.noGlow
        ? `linear-gradient(${angle}deg, ${mixHex(bg, bg2 || '#ffffff', light ? 0.04 : 0.03)} 0%, ${bg} 55%, ${(bg2 ? mixHex(bg2, '#000000', light ? 0 : 0.10) : mixHex(bg, '#000000', light ? 0 : 0.10))} 100%)`
        : `radial-gradient(120% 90% at 8% -10%, ${rgbaHex(g1, light ? 0.28 : 0.46)} 0%, transparent 55%), radial-gradient(120% 90% at 100% 108%, ${rgbaHex(g2, light ? 0.24 : 0.40)} 0%, transparent 58%), ${baseBg}`,
      '--glow': `radial-gradient(34% 34% at 14% 12%, ${rgbaHex(g1, light ? 0.26 : 0.42)}, transparent 62%), radial-gradient(30% 30% at 88% 18%, ${rgbaHex(g2, light ? 0.24 : 0.40)}, transparent 62%), radial-gradient(38% 38% at 54% 92%, ${rgbaHex(g1, light ? 0.14 : 0.22)}, transparent 62%)`
    }
  }
}

const themePreview = (t) => {
  if (t.kind === 'tok') {
    const p = themePalette(t)
    return { background: p.vars['--app-bg'] }
  }
  return undefined
}


const PHOTO_FILTERS = [
  { id: 'none', name: 'Оригинал', css: 'none' },
  { id: 'bw', name: 'Ч/Б', css: 'grayscale(1) contrast(1.08)' },
  { id: 'warm', name: 'Тёплый', css: 'sepia(.28) saturate(1.25) contrast(1.02)' },
  { id: 'cold', name: 'Холодный', css: 'hue-rotate(-14deg) saturate(1.2) brightness(1.03)' },
  { id: 'vivid', name: 'Яркий', css: 'saturate(1.55) contrast(1.12)' },
  { id: 'soft', name: 'Мягкий', css: 'brightness(1.06) saturate(.92) contrast(.96)' }
]

const hexToBytes = (h) => Uint8Array.from(h.match(/.{2}/g).map((b) => parseInt(b, 16)))
const bytesToHex = (b) => Array.from(b).map((x) => x.toString(16).padStart(2, '0')).join('')
const initials = (n) => (n || '?').trim().slice(0, 1).toUpperCase()
const fmtTime = (ts) => new Date(ts).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
const dmId = (p) => 'dm:' + p
const isDm = (c) => !!c && c.type === 'dm'
const short = (p) => (p ? p.slice(0, 6) + '…' + p.slice(-4) : '')
// Service/control messages that never render as chat bubbles.
const isControl = (m) => !!(m.re || m.del || m.ed || (m.pin !== undefined) || m.ty || m.rd || m.gav || m.chess || m.ttt || m.words || (m.av && !m.x && !m.a) || (!m.x && !(m.a && m.a.length) && !m.st && !m.av && !m.gav))
const mmss = (s) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
// Russian plural for counters: pluralWord(1,'победа','победы','побед') -> 'победа'.
const pluralWord = (n, one, few, many) => {
  const a = Math.abs(Number(n) || 0) % 100
  const b = a % 10
  return a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many
}

const fmtListTime = (ts) => {
  if (!ts) return ''
  const d = new Date(ts)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return fmtTime(ts)
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit' })
}

const dayLabel = (ts) => {
  const d = new Date(ts)
  const today = new Date()
  const y = new Date(Date.now() - 86400000)
  const same = (a, b) => a.toDateString() === b.toDateString()
  if (same(d, today)) return 'Сегодня'
  if (same(d, y)) return 'Вчера'
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })
}

const parseInvite = (s) => {
  const m = String(s).match(/j=([a-zA-Z0-9_-]+)\.([A-Za-z0-9_-]+)(?:\.([^&\s#]+))?/) || String(s).match(/^([a-zA-Z0-9_-]+)\.([A-Za-z0-9_-]+)(?:\.([^&\s#]+))?$/)
  if (!m) return null
  let name = ''
  if (m[3]) { try { name = decodeURIComponent(m[3]) } catch { name = m[3] } }
  return { id: m[1], key: m[2], name }
}

const normalize = (d) => {
  if (!d) return null
  return {
    sk: d.sk || null,
    name: d.name || '',
    username: d.username || '',
    login: d.login || '',
    recovery: d.recovery || '',
    email: d.email || '',
    otp: d.otp === true,
    tg: d.tg === true,
    chats: (d.chats || []).map((c) => ({ type: 'group', ...c })),
    msgs: d.msgs || {},
    outbox: d.outbox || [],
    unread: d.unread || {},
    hidden: d.hidden || [],
    blocked: d.blocked || [],
    games: d.games || {},
    music: d.music || [],
    musicLikes: d.musicLikes || [],
    ratings: d.ratings || {},
    hideNy: d.hideNy === true,
    avatars: d.avatars || {},
    avatar: d.avatar || null,
    stickerPacks: d.stickerPacks || [],
    sound: d.sound !== false,
    notify: d.notify !== false,
    drafts: Object.fromEntries(
      Object.entries(d.drafts || {})
        .map(([k, v]) => [k, typeof v === 'string' ? { t: v, at: Date.now() } : v])
        .filter(([, v]) => v && v.t && Date.now() - (v.at || 0) < 3 * 86400000)
    ),
    accent: d.accent || 'blue',
    theme: d.theme || 'dark',
    fontScale: d.fontScale || 'normal',
    bubbleStyle: d.bubbleStyle || 'classic',
    msgRadius: typeof d.msgRadius === 'number' ? Math.min(30, Math.max(4, d.msgRadius)) : (BUBBLE_RADIUS[d.bubbleStyle] || 16),
    msgWidth: typeof d.msgWidth === 'number' ? Math.min(92, Math.max(55, d.msgWidth)) : 76,
    msgGap: typeof d.msgGap === 'number' ? Math.min(10, Math.max(0, d.msgGap)) : 3,
    fontFamily: ['system', 'rounded', 'serif', 'mono'].includes(d.fontFamily) ? d.fontFamily : 'system',
    msgWeight: ['normal', 'medium', 'bold'].includes(d.msgWeight) ? d.msgWeight : 'normal',
    chatPreview: d.chatPreview !== false,
    emojiStatus: typeof d.emojiStatus === 'string' ? d.emojiStatus.slice(0, 8) : '',
    sendEffect: ['auto', 'none', 'corn', 'party', 'love', 'stars'].includes(d.sendEffect) ? d.sendEffect : 'auto',
    wallpaperAnim: d.wallpaperAnim === true,
    chatStyles: Object.fromEntries(
      Object.entries(d.chatStyles || {})
        .filter(([, v]) => v && (WALLPAPERS.some((w) => w.id === v.wallpaperId) || CHAT_THEMES.some(([id]) => id && id === v.theme)))
        .map(([k, v]) => [k, {
          ...(WALLPAPERS.some((w) => w.id === v.wallpaperId) ? { wallpaperId: v.wallpaperId } : {}),
          ...(CHAT_THEMES.some(([id]) => id && id === v.theme) ? { theme: v.theme } : {})
        }])
        .slice(0, 120)
    ),
    profileBg: PROFILE_COVERS.some(([id]) => id && id === d.profileBg) ? d.profileBg : '',
    avatarAnim: d.avatarAnim === true,
    autoMode: d.autoMode === 'sunset' ? 'sunset' : 'time',
    geo: d.geo && Number.isFinite(Number(d.geo.lat)) && Number.isFinite(Number(d.geo.lon))
      ? { lat: Math.max(-65, Math.min(65, Number(d.geo.lat))), lon: Math.max(-180, Math.min(180, Number(d.geo.lon))) }
      : null,
    customThemes: Array.isArray(d.customThemes)
      ? d.customThemes.filter((t) => t && t.id && t.name && hexToRgbArr(t.bg) && hexToRgbArr(t.ink)).slice(0, 60)
      : [],
    autoStart: /^\d{2}:\d{2}$/.test(d.autoStart || '') ? d.autoStart : '07:00',
    autoEnd: /^\d{2}:\d{2}$/.test(d.autoEnd || '') ? d.autoEnd : '23:00',
    animations: d.animations !== false,
    wallpaper: d.wallpaper !== false,
    wallpaperId: d.wallpaperId || 'default',
    wallpaperCustom: typeof d.wallpaperCustom === 'string' ? d.wallpaperCustom : '',
    wallpaperDim: typeof d.wallpaperDim === 'number' ? Math.min(60, Math.max(0, d.wallpaperDim)) : 0,
    glow: d.glow !== false,
    stories: Array.isArray(d.stories)
      ? d.stories.filter((s) => s && s.id && s.pub && Number.isFinite(Number(s.at)) && Date.now() - Number(s.at) < STORY_TTL).slice(0, 200)
      : [],
    storySeen: d.storySeen && typeof d.storySeen === 'object'
      ? Object.fromEntries(Object.entries(d.storySeen).slice(-1000))
      : {},
    transcribe: d.transcribe !== false,
    scheduleGroup: d.scheduleGroup || null,
    alarm: normalizeAlarm(d.alarm),
    phoneServer: d.phoneServer || null,
    phoneAuto: d.phoneAuto === true,
    phoneMedia: d.phoneMedia !== false,
    translateTo: d.translateTo || 'ru',
    lastSeen: d.lastSeen || {}
  }
}

const pseudoWave = (seed, n = 28) => {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) % 100000
  return Array.from({ length: n }, (_, i) => {
    h = (h * 1103515245 + 12345) % 2147483648
    return 0.15 + ((h >> 8) % 100) / 130
  })
}

function Voice({ at, sk }) {
  const [url, setUrl] = useState('')
  const [playing, setPlaying] = useState(false)
  const [pos, setPos] = useState(0)
  const [dur, setDur] = useState(at.dur || 0)
  const [rate, setRate] = useState(1)
  const [showTr, setShowTr] = useState(false)
  const audioRef = useRef(null)
  const bars = at.wv && at.wv.length ? at.wv : pseudoWave(at.path || 'x')

  useEffect(() => {
    if (at.url) { setUrl(at.url); return }
    if (!sk) return
    let dead = false
    mediaUrl(at, sk).then((u) => { if (!dead) setUrl(u) }).catch(() => {})
    return () => { dead = true }
  }, [sk, at.path, at.url])

  useEffect(() => {
    const a = audioRef.current
    if (!a) return
    const onTime = () => setPos(a.currentTime)
    const onEnd = () => { setPlaying(false); setPos(0) }
    const onMeta = () => { if (isFinite(a.duration) && a.duration > 0) setDur(a.duration) }
    a.addEventListener('timeupdate', onTime)
    a.addEventListener('ended', onEnd)
    a.addEventListener('loadedmetadata', onMeta)
    a.playbackRate = rate
    return () => {
      a.removeEventListener('timeupdate', onTime)
      a.removeEventListener('ended', onEnd)
      a.removeEventListener('loadedmetadata', onMeta)
    }
  }, [url])

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = rate
  }, [rate])

  const toggle = () => {
    const a = audioRef.current
    if (!a || !url) return
    if (playing) { a.pause(); setPlaying(false) }
    else { a.play().then(() => setPlaying(true)).catch(() => {}) }
  }
  const seek = (e) => {
    const a = audioRef.current
    if (!a || !dur) return
    const r = e.currentTarget.getBoundingClientRect()
    const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))
    a.currentTime = x * dur
    setPos(a.currentTime)
  }
  const pct = dur ? pos / dur : 0
  const shown = playing || pos > 0 ? Math.floor(pos) : Math.round(dur)

  return (
    <div className="voice-wrap">
      <div className="voice">
        {url && <audio ref={audioRef} src={url} preload="metadata" />}
        <button className="voice-play" onClick={toggle} disabled={!url}>{playing ? <Icon name="pause" size={20} /> : <Icon name="play" size={20} />}</button>
        <div className="voice-bars" onClick={seek}>
          {bars.map((v, i) => (
            <span key={i} style={{ height: Math.max(3, Math.round(v * 22)) + 'px', opacity: i / bars.length <= pct ? 1 : 0.35 }} />
          ))}
        </div>
        <span className="voice-time">{mmss(shown)}</span>
        <button className="voice-rate" onClick={() => setRate((r) => (r === 1 ? 1.5 : r === 1.5 ? 2 : 1))}>{rate}×</button>
        {at.tr ? <button className="voice-tr" onClick={(e) => { e.stopPropagation(); setShowTr((v) => !v) }}>{showTr ? 'скрыть' : 'текст'}</button> : null}
      </div>
      {showTr && at.tr ? <div className="voice-text">{at.tr}</div> : null}
    </div>
  )
}

function TextWithLinks({ text }) {
  if (!text) return null
  const parts = String(text).split(/(https?:\/\/[^\s]+)/g)
  return (
    <span className="text">
      {parts.map((p, i) => (/^https?:\/\//.test(p)
        ? <a key={i} href={p} target="_blank" rel="noopener noreferrer">{p}</a>
        : p))}
    </span>
  )
}

async function makePoster(file) {
  try {
    const url = URL.createObjectURL(file)
    const v = document.createElement('video')
    v.src = url
    v.muted = true
    v.playsInline = true
    v.preload = 'metadata'
    await new Promise((res) => { v.onloadeddata = res; v.onerror = res; setTimeout(res, 2600) })
    if (v.videoWidth) { try { v.currentTime = 0.12 } catch {} }
    await new Promise((res) => { v.onseeked = res; setTimeout(res, 900) })
    const vw = v.videoWidth || 320
    const vh = v.videoHeight || 180
    const c = document.createElement('canvas')
    c.width = 360
    c.height = Math.max(1, Math.round(vh / vw * 360))
    const ctx = c.getContext('2d')
    try { ctx.drawImage(v, 0, 0, c.width, c.height) } catch {}
    URL.revokeObjectURL(url)
    return c.toDataURL('image/jpeg', 0.55)
  } catch { return '' }
}

// Re-encodes a video at a lower resolution/bitrate on-device (free, no server).
// Returns a small webm blob, or throws so the caller can fall back to the original.
async function compressVideo(url, opts = {}) {
  const { maxDim = 720, bitrate = 1400000, start = 0, end = 0, muted = false, onProgress } = opts
  // Build the audio graph synchronously so the user gesture can unblock the context.
  let ac = null
  let audioDest = null
  if (!muted) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext
      ac = new AC()
      audioDest = ac.createMediaStreamDestination()
      // Resume inside the gesture so the recorded audio is not silent.
      ac.resume().catch(() => {})
    } catch { ac = null }
  }
  const v = document.createElement('video')
  v.src = url
  v.playsInline = true
  v.preload = 'auto'
  v.muted = false
  v.volume = 0.0001
  v.style.cssText = 'position:fixed;left:0;bottom:0;width:2px;height:2px;opacity:0.01;pointer-events:none'
  document.body.appendChild(v)
  // Without the audio graph the re-encode would be silent — better to fall back to the original.
  if (!muted && !ac) {
    try { v.remove() } catch {}
    throw new Error('audio unavailable')
  }
  const cleanup = () => {
    try { v.pause() } catch {}
    try { v.removeAttribute('src'); v.load() } catch {}
    try { v.remove() } catch {}
    try { if (ac) ac.close() } catch {}
  }
  try {
    await new Promise((res, rej) => {
      v.onloadedmetadata = () => res()
      v.onerror = () => rej(new Error('video load'))
      setTimeout(res, 5000)
    })
    const vw = v.videoWidth || 0
    const vh = v.videoHeight || 0
    if (!vw || !vh) throw new Error('no video dimensions')
    const scale = Math.min(1, maxDim / Math.max(vw, vh))
    const w = Math.max(2, Math.round((vw * scale) / 2) * 2)
    const h = Math.max(2, Math.round((vh * scale) / 2) * 2)
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d', { alpha: false })
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, w, h)
    const stream = canvas.captureStream(30)
    if (ac && audioDest) {
      try {
        const srcNode = ac.createMediaElementSource(v)
        srcNode.connect(audioDest)
        await ac.resume().catch(() => {})
        if (ac.state !== 'running') throw new Error('audio suspended')
        audioDest.stream.getAudioTracks().forEach((t) => stream.addTrack(t))
      } catch (e) {
        if (!muted) throw e // silent re-encode is worse than the original — let the caller fall back
      }
    }
    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus') ? 'video/webm;codecs=vp9,opus'
      : MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus') ? 'video/webm;codecs=vp8,opus'
        : MediaRecorder.isTypeSupported('video/webm') ? 'video/webm' : ''
    if (!mime) throw new Error('no recorder')
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate, audioBitsPerSecond: 64000 })
    const chunks = []
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data) }
    const stopped = new Promise((res) => { rec.onstop = res })
    if (start > 0.05) {
      try { v.currentTime = start } catch {}
      await new Promise((r) => { v.onseeked = r; setTimeout(r, 800) })
    }
    rec.start(300)
    let raf = 0
    let lastDraw = 0
    const draw = (now) => {
      raf = requestAnimationFrame(draw)
      if (now - lastDraw < 30) return
      lastDraw = now
      try { ctx.drawImage(v, 0, 0, w, h) } catch {}
      if (onProgress && end > start) onProgress(Math.min(1, Math.max(0, (v.currentTime - start) / (end - start))))
    }
    const done = new Promise((resolve) => {
      let fin = false
      const stop = () => { if (fin) return; fin = true; clearInterval(iv); clearTimeout(guard); resolve() }
      const iv = setInterval(() => { if (end && v.currentTime >= end) stop() }, 120)
      const guard = setTimeout(stop, (Math.max(1, (end || v.duration || 60) - start) * 1000) + 10000)
      v.addEventListener('ended', stop, { once: true })
    })
    raf = requestAnimationFrame(draw)
    await v.play().catch(() => {})
    await done
    cancelAnimationFrame(raf)
    try { rec.stop() } catch {}
    await stopped
    try { stream.getTracks().forEach((t) => t.stop()) } catch {}
    const blob = new Blob(chunks, { type: 'video/webm' })
    cleanup()
    if (!blob.size) throw new Error('empty recording')
    return blob
  } catch (e) {
    cleanup()
    throw e
  }
}

function lastSeenText(ts) {
  if (!ts) return ''
  const d = Date.now() - ts
  if (d < 60000) return 'был(а) только что'
  const m = Math.floor(d / 60000)
  if (m < 60) return 'был(а) ' + m + ' мин назад'
  const h = Math.floor(m / 60)
  if (h < 24) return 'был(а) ' + h + ' ч назад'
  const days = Math.floor(h / 24)
  if (days === 1) return 'был(а) вчера'
  if (days < 7) return 'был(а) ' + days + ' дн назад'
  return 'был(а) ' + new Date(ts).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })
}

function sessionSeen(ts) {
  if (!ts) return 'нет данных'
  const d = Date.now() - ts
  if (d < 2 * 60000) return 'в сети'
  const m = Math.floor(d / 60000)
  if (m < 60) return m + ' мин назад'
  const h = Math.floor(m / 60)
  if (h < 24) return h + ' ч назад'
  const days = Math.floor(h / 24)
  if (days === 1) return 'вчера'
  if (days < 7) return days + ' дн назад'
  return new Date(ts).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })
}

function getDeviceId() {
  try {
    let id = localStorage.getItem('ms.deviceId')
    if (!id || !/^[a-zA-Z0-9_-]{6,40}$/.test(id)) {
      id = randomId(12)
      localStorage.setItem('ms.deviceId', id)
    }
    return id
  } catch {
    return 'web-' + randomId(6)
  }
}

function getDeviceInfo() {
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || ''
  const native = (() => { try { return Capacitor.isNativePlatform() } catch { return false } })()
  let platform = 'Web'
  if (native) platform = 'Android'
  else if (/Android/i.test(ua)) platform = 'Android'
  else if (/iPhone|iPad|iPod/i.test(ua)) platform = 'iOS'
  else if (/Windows/i.test(ua)) platform = 'Windows'
  else if (/Mac OS X/i.test(ua)) platform = 'macOS'
  else if (/Linux/i.test(ua)) platform = 'Linux'
  let browser = 'Браузер'
  if (native) browser = 'CornGram'
  else if (/Edg\//.test(ua)) browser = 'Edge'
  else if (/OPR\//.test(ua)) browser = 'Opera'
  else if (/Chrome\//.test(ua)) browser = 'Chrome'
  else if (/Firefox\//.test(ua)) browser = 'Firefox'
  else if (/Safari\//.test(ua)) browser = 'Safari'
  return { name: browser + (platform !== 'Web' ? ' · ' + platform : ''), platform, ua: ua.slice(0, 240) }
}

function nameHue(name) {  const s = String(name || '?')
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360
  return h
}

function Avatar({ av, name, size = 48, sk }) {
  const [url, setUrl] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!av?.path || !sk) { setUrl(''); return }
    let dead = false
    mediaUrl(av, sk).then((u) => { if (!dead) setUrl(u) }).catch(() => {})
    return () => { dead = true }
  }, [av?.path, sk, attempt])
  if (url) return <img className="ava-img" style={{ width: size, height: size }} src={url} alt=""
    onError={() => { setUrl(''); if (attempt < 1) setTimeout(() => setAttempt((n) => n + 1), 400) }} />
  const hue = nameHue(name)
  return (
    <div
      className="ava"
      style={{
        width: size, height: size, fontSize: Math.round(size / 2.7),
        background: `linear-gradient(135deg, hsl(${hue} 68% 56%), hsl(${(hue + 42) % 360} 70% 46%))`
      }}
    >
      {initials(name)}
    </div>
  )
}

function StoryBar({ groups, myPub, myName, myAv, sk, seen, onOpen, onAdd }) {
  const own = groups.find((g) => g.pub === myPub)
  const firstStory = own ? (own.items.find((s) => !seen[s.id]) || own.items[0]) : null
  return (
    <div className="story-bar">
      <button type="button" className="story-item" onClick={() => { if (firstStory) onOpen(myPub, firstStory.id); else onAdd() }}>
        <span className="story-ring">
          <Avatar av={myAv} name={myName} size={58} sk={sk} />
          <span
            className="story-plus"
            role="button"
            title="Добавить историю"
            onClick={(e) => { e.stopPropagation(); onAdd() }}
          ><Icon name="plus" size={13} stroke={3} /></span>
        </span>
        <span className="story-name">Моя история</span>
      </button>
      {groups.filter((g) => g.pub !== myPub).map((g) => {
        const first = g.items.find((s) => !seen[s.id]) || g.items[0]
        return (
          <button type="button" key={g.pub} className="story-item" onClick={() => onOpen(g.pub, first.id)}>
            <span className={'story-ring' + (g.unseen ? '' : ' seen')}>
              <Avatar av={g.av} name={g.name} size={58} sk={sk} />
            </span>
            <span className="story-name">{g.name}</span>
          </button>
        )
      })}
    </div>
  )
}

function StoryMedia({ at, sk, muted, onDuration }) {
  const [url, setUrl] = useState('')
  const [err, setErr] = useState(false)
  const video = at && (at.kind === 'video' || /^video\//.test(at.mime || ''))
  useEffect(() => {
    if (!at?.path || !sk) { setErr(true); return }
    let dead = false
    setErr(false)
    setUrl('')
    mediaUrl(at, sk).then((u) => { if (!dead) setUrl(u) }).catch(() => { if (!dead) setErr(true) })
    return () => { dead = true }
  }, [at?.path, sk])
  if (err) return <div className="sv-missing">Медиа недоступно</div>
  if (!url) return <div className="sv-loading">Загрузка…</div>
  if (video) {
    return <video className="sv-media" src={url} autoPlay playsInline muted={muted} onLoadedMetadata={(e) => onDuration?.(e.currentTarget.duration * 1000)} />
  }
  return <img className="sv-media" src={url} alt="" />
}

function StoryViewer({ group, myPub, sk, startId, seen, onClose, onSeen, onDelete, onReply }) {
  const items = group.items
  const [i, setI] = useState(() => Math.max(0, items.findIndex((s) => s.id === startId)))
  const [paused, setPaused] = useState(false)
  const [prog, setProg] = useState(0)
  const [reply, setReply] = useState('')
  const [muted, setMuted] = useState(true)
  const progRef = useRef(0)
  const durRef = useRef(5000)
  const downRef = useRef(null)
  const own = group.pub === myPub
  const story = items[Math.min(i, items.length - 1)]

  useEffect(() => {
    setI(Math.max(0, items.findIndex((s) => s.id === startId)))
  }, [group.pub, startId])
  useEffect(() => {
    if (i > items.length - 1) setI(Math.max(0, items.length - 1))
  }, [items.length, i])
  useEffect(() => {
    progRef.current = 0
    setProg(0)
    durRef.current = 5000
    setReply('')
  }, [story?.id])
  useEffect(() => { if (story) onSeen(story) }, [story?.id])

  useEffect(() => {
    if (paused || !story) return
    const id = setInterval(() => {
      progRef.current += 50 / durRef.current
      if (progRef.current >= 1) {
        progRef.current = 0
        setProg(0)
        if (i < items.length - 1) setI(i + 1)
        else onClose()
        return
      }
      setProg(progRef.current)
    }, 50)
    return () => clearInterval(id)
  }, [paused, story?.id, i, items.length])

  const step = (d) => {
    if (d > 0) {
      if (i < items.length - 1) setI(i + 1)
      else onClose()
    } else if (i > 0) setI(i - 1)
  }

  useEffect(() => {
    const k = (e) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight') step(1)
      else if (e.key === 'ArrowLeft') step(-1)
      else if (e.key === ' ') { e.preventDefault(); setPaused((p) => !p) }
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [i, items.length])

  if (!story) return null

  const onDown = (e) => {
    if (e.target.closest('input,button,textarea,form')) return
    downRef.current = { t: Date.now(), x: e.clientX }
    setPaused(true)
  }
  const onUp = (e) => {
    if (!downRef.current) { setPaused(false); return }
    const d = downRef.current
    downRef.current = null
    setPaused(false)
    if (Date.now() - d.t > 280) return
    const w = window.innerWidth
    if (d.x < w * 0.32) step(-1)
    else if (d.x > w * 0.68) step(1)
  }

  return (
    <div className="story-viewer">
      <div className="sv-stage" onPointerDown={onDown} onPointerUp={onUp} onPointerCancel={() => { downRef.current = null; setPaused(false) }}>
        <div className="sv-bars">
          {items.map((s, k) => (
            <span className="sv-bar" key={s.id}><i style={{ width: k < i ? '100%' : k === i ? (prog * 100) + '%' : '0%' }} /></span>
          ))}
        </div>
        <div className="sv-head">
          <Avatar av={group.av} name={group.name} size={34} sk={sk} />
          <div className="sv-who">
            <b>{own ? 'Моя история' : group.name}</b>
            <span>{storyTime(story.at)}</span>
          </div>
          {own && <span className="sv-views"><Icon name="eye" size={15} /> {(story.views || []).length}</span>}
          {own && <button type="button" className="sv-ico" title="Удалить историю" onClick={() => onDelete(story)}><Icon name="trash" size={18} /></button>}
          <button type="button" className="sv-ico" title="Закрыть" onClick={onClose}><Icon name="close" size={22} /></button>
        </div>
        <div className="sv-body">
          {story.m ? (
            <StoryMedia
              at={story.m}
              sk={sk}
              muted={muted}
              onDuration={(ms) => { durRef.current = Math.min(30000, Math.max(2500, ms || 5000)) }}
            />
          ) : (
            <div className="sv-text" style={{ background: STORY_BGS[(story.bg || 0) % STORY_BGS.length] }}>{story.x || ''}</div>
          )}
          {story.m && story.x ? <div className="sv-caption">{story.x}</div> : null}
          {story.m && (story.m.kind === 'video' || /^video\//.test(story.m.mime || '')) ? (
            <button type="button" className={'sv-sound' + (muted ? '' : ' on')} onClick={() => setMuted((m) => !m)} title={muted ? 'Включить звук' : 'Выключить звук'}>
              <Icon name="volume" size={18} />
            </button>
          ) : null}
          {paused ? <div className="sv-paused"><Icon name="pause" size={26} /></div> : null}
        </div>
        {!own && (
          <form className="sv-reply" onSubmit={(e) => { e.preventDefault(); const t = reply.trim(); if (!t) return; onReply(story, t); setReply('') }}>
            <input value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Ответить…" maxLength={500} />
            <button type="submit" className="sv-send" disabled={!reply.trim()}><Icon name="send" size={18} /></button>
          </form>
        )}
      </div>
    </div>
  )
}

function StoryComposer({ state, busy, onClose, onPick, onChange, onPublish }) {
  const text = state.text || ''
  const can = !!(state.file || text.trim())
  return (
    <div className="story-compose-ov" onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <div className="story-compose">
        <div className="sc-head">
          <button type="button" className="icon" onClick={onClose}><Icon name="close" size={20} /></button>
          <b>Новая история</b>
          <button type="button" className="sc-pub" disabled={!can || busy} onClick={onPublish}>{busy ? 'Публикую…' : 'Опубликовать'}</button>
        </div>
        <div className="sc-preview" onClick={() => { if (!state.file) onPick() }}>
          {state.url ? (
            state.kind === 'video'
              ? <video src={state.url} autoPlay muted loop playsInline />
              : <img src={state.url} alt="" />
          ) : (
            <div className="sc-textprev" style={{ background: STORY_BGS[(state.bg || 0) % STORY_BGS.length] }}>{text.trim() || 'Текст истории'}</div>
          )}
          {!state.file ? <div className="sc-pick"><Icon name="camera" size={22} /> Фото или видео</div> : null}
          {state.file ? <button type="button" className="sc-change" onClick={(e) => { e.stopPropagation(); onPick() }}>Заменить</button> : null}
        </div>
        <textarea className="field sc-caption" maxLength={500} placeholder="Подпись к истории…" value={text} onChange={(e) => onChange({ text: e.target.value })} />
        {!state.file ? (
          <div className="sc-bgs">
            {STORY_BGS.map((bg, k) => (
              <button type="button" key={k} className={'sc-bg' + ((state.bg || 0) === k ? ' active' : '')} style={{ background: bg }} onClick={() => onChange({ bg: k })} />
            ))}
          </div>
        ) : null}
        <p className="muted small center sc-hint">История видна контактам 24 часа</p>
      </div>
    </div>
  )
}

function PendingItem({ p, onRemove }) {
  const [playing, setPlaying] = useState(false)
  const audioRef = useRef(null)

  useEffect(() => {
    if (p.kind !== 'voice') return
    const a = new Audio(p.url)
    audioRef.current = a
    const onEnd = () => setPlaying(false)
    a.addEventListener('ended', onEnd)
    return () => { a.pause(); a.removeEventListener('ended', onEnd) }
  }, [p.url, p.kind])

  const toggle = () => {
    const a = audioRef.current
    if (!a) return
    if (playing) { a.pause(); setPlaying(false) }
    else { a.play().then(() => setPlaying(true)).catch(() => {}) }
  }

  return (
    <div className="pending-item">
      {p.kind === 'photo' ? <img src={p.url} alt="" /> :
        p.kind === 'voice' ? (
          <button className="p-voice" onClick={toggle}>{playing ? <Icon name="pause" size={20} /> : <Icon name="play" size={20} />} {mmss(Math.round(p.dur || 0))}</button>
        ) :
          p.kind === 'video' ? <div className="p-file"><Icon name="video" size={15} /> {p.name}</div> :
            <div className="p-file"><Icon name="file" size={15} /> {p.name}</div>}
      {p.status === 'uploading' && <span className="p-status"><span className="spinner" /></span>}
      {p.status === 'error' && <span className="p-status err">!</span>}
      <button className="p-del" onClick={onRemove}><Icon name="close" size={13} /></button>
    </div>
  )
}

function PackSticker({ st, sk, onClick }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    if (!sk || !st?.path) return
    let dead = false
    mediaUrl({ path: st.path, k: st.k }, sk).then((u) => { if (!dead) setUrl(u) }).catch(() => {})
    return () => { dead = true }
  }, [sk, st?.path])
  return (
    <button className="sticker-btn pack" onClick={onClick}>
      {url ? <img src={url} alt="" /> : <span className="spinner" />}
    </button>
  )
}

function VideoEditor({ v, onCancel, onSend }) {
  const ref = useRef(null)
  const [dur, setDur] = useState(0)
  const [start, setStart] = useState(0)
  const [end, setEnd] = useState(0)
  const [muted, setMuted] = useState(false)
  const [compress, setCompress] = useState(() => (v.size || 0) > 12 * 1024 * 1024)
  const [cur, setCur] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onMeta = () => { const d = el.duration || 0; setDur(d); setEnd(d) }
    const onTime = () => {
      setCur(el.currentTime)
      if (end && el.currentTime >= end) { el.currentTime = start; el.play().catch(() => {}) }
      if (el.currentTime < start) el.currentTime = start
    }
    el.addEventListener('loadedmetadata', onMeta)
    el.addEventListener('timeupdate', onTime)
    return () => { el.removeEventListener('loadedmetadata', onMeta); el.removeEventListener('timeupdate', onTime) }
  }, [v.url, start, end])
  useEffect(() => { const el = ref.current; if (el) el.muted = muted }, [muted])
  const pct = (x) => (dur ? (x / dur) * 100 : 0)
  return (
    <div className="editor">
      <div className="editor-top">
        <button className="icon" onClick={onCancel}><Icon name="close" size={20} /></button>
        <span className="editor-title">Видео</span>
        <button className="btn small" onClick={() => onSend({ start, end, muted, compress })}>Отправить</button>
      </div>
      <div className="editor-stage">
        <video ref={ref} src={v.url} playsInline autoPlay loop style={{ maxHeight: '58dvh', borderRadius: 12 }} />
      </div>
      <div className="trim-wrap">
        <div className="trim-track">
          <div className="trim-sel" style={{ left: pct(start) + '%', width: Math.max(2, pct(end) - pct(start)) + '%' }} />
          <div className="trim-head" style={{ left: pct(cur) + '%' }} />
        </div>
        <div className="trim-times"><span>{mmss(Math.floor(start))}</span><span>{mmss(Math.floor(end))}</span></div>
        <label className="trim-row">
          <span className="muted small">Начало</span>
          <input type="range" min="0" max={dur || 0} step="0.1" value={start} onChange={(e) => setStart(Math.min(Number(e.target.value), Math.max(0, end - 1)))} />
        </label>
        <label className="trim-row">
          <span className="muted small">Конец</span>
          <input type="range" min="0" max={dur || 0} step="0.1" value={end} onChange={(e) => setEnd(Math.max(Number(e.target.value), start + 1))} />
        </label>
        <button className={`chip ${muted ? 'active' : ''}`} onClick={() => setMuted((m) => !m)}>
          {muted ? <Icon name="volume-off" size={16} /> : <Icon name="volume" size={16} />} Звук {muted ? 'выкл' : 'вкл'}
        </button>
        <button className={`chip ${compress ? 'active' : ''}`} onClick={() => setCompress((c) => !c)}>
          <Icon name={compress ? 'check' : 'video'} size={16} /> Сжать (быстрее отправится)
        </button>
      </div>
    </div>
  )
}

function Camera({ onClose, onShot }) {
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const [facing, setFacing] = useState('environment')
  const [ready, setReady] = useState(false)
  const [err, setErr] = useState(false)
  useEffect(() => {
    let dead = false
    async function start() {
      try { streamRef.current?.getTracks().forEach((t) => t.stop()) } catch {}
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false
        })
        if (dead) { stream.getTracks().forEach((t) => t.stop()); return }
        streamRef.current = stream
        if (videoRef.current) { videoRef.current.srcObject = stream; videoRef.current.play().catch(() => {}) }
        setReady(true)
      } catch { setErr(true) }
    }
    start()
    return () => { dead = true; try { streamRef.current?.getTracks().forEach((t) => t.stop()) } catch {} }
  }, [facing])
  const shoot = () => {
    const v = videoRef.current
    if (!v || !v.videoWidth) return
    const c = document.createElement('canvas')
    c.width = v.videoWidth
    c.height = v.videoHeight
    const ctx = c.getContext('2d')
    if (facing === 'user') { ctx.translate(c.width, 0); ctx.scale(-1, 1) }
    ctx.drawImage(v, 0, 0, c.width, c.height)
    c.toBlob((blob) => { if (blob) onShot(blob) }, 'image/jpeg', 0.9)
  }
  return (
    <div className="camera">
      {err
        ? <div className="cam-err">Нет доступа к камере</div>
        : <video ref={videoRef} playsInline muted autoPlay className={facing === 'user' ? 'mirror' : ''} />}
      <div className="cam-bar">
        <button className="icon" onClick={onClose}><Icon name="close" size={26} /></button>
        <button className="cam-shutter" onClick={shoot} disabled={!ready} aria-label="Снять"><span /></button>
        <button className="icon" onClick={() => { setReady(false); setFacing((f) => (f === 'user' ? 'environment' : 'user')) }}><Icon name="flip" size={24} /></button>
      </div>
    </div>
  )
}

const VK_TOPIC = 'https://vk.ru/topic-477424_39136979?offset=0'

// Parse VK topic HTML for document attachments (title / ext / date / url).
function parseVkDocs(html) {
  const s = html.replace(/\\"/g, '"').replace(/\\\//g, '/')
  const out = []
  const seen = new Set()
  const re = /\{"[^{}]*?"title":"((?:[^"\\]|\\.)*)"[^{}]*?"ext":"([a-z0-9]+)"[^{}]*?"date":(\d+)[^{}]*?"url":"((?:[^"\\]|\\.)*)"[^{}]*?\}/g
  let m
  while ((m = re.exec(s))) {
    const url = m[4]
    if (seen.has(url)) continue
    seen.add(url)
    let title = m[1]
    try { title = JSON.parse('"' + m[1] + '"') } catch {}
    out.push({ title, ext: m[2], date: parseInt(m[3], 10) * 1000, url })
  }
  out.sort((a, b) => b.date - a.date)
  return out.slice(0, 20)
}

// Read word/document.xml out of a .docx (ZIP) without libraries.
async function docxXml(buf) {
  const u8 = new Uint8Array(buf)
  const dv = new DataView(buf)
  let eocd = -1
  const min = Math.max(0, u8.length - 66000)
  for (let i = u8.length - 22; i >= min; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('zip')
  const count = dv.getUint16(eocd + 10, true)
  let off = dv.getUint32(eocd + 16, true)
  let target = null
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(off, true) !== 0x02014b50) break
    const method = dv.getUint16(off + 10, true)
    const compSize = dv.getUint32(off + 20, true)
    const nameLen = dv.getUint16(off + 28, true)
    const extraLen = dv.getUint16(off + 30, true)
    const commentLen = dv.getUint16(off + 32, true)
    const localOff = dv.getUint32(off + 42, true)
    const name = new TextDecoder().decode(u8.subarray(off + 46, off + 46 + nameLen))
    if (name === 'word/document.xml') { target = { method, compSize, localOff }; break }
    off += 46 + nameLen + extraLen + commentLen
  }
  if (!target) throw new Error('no xml')
  const lo = target.localOff
  const lNameLen = dv.getUint16(lo + 26, true)
  const lExtraLen = dv.getUint16(lo + 28, true)
  const start = lo + 30 + lNameLen + lExtraLen
  let data = u8.subarray(start, start + target.compSize)
  if (target.method === 8) {
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
    data = new Uint8Array(await new Response(stream).arrayBuffer())
  }
  return new TextDecoder().decode(data)
}

function xmlToText(xml) {
  return xml
    .replace(/<w:p[ >]/g, '\n<w:p ')
    .replace(/<w:tab\s*\/>/g, '    ')
    .replace(/<w:br\s*\/>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

async function docxText(buf) {
  return xmlToText(await docxXml(buf))
}

// Parse the "ЛИСТ ЗАМЕН" tables into structured replacement rows.
function parseVkChanges(xml) {
  const entries = []
  const parts = xml.split('<w:tbl')
  for (let i = 1; i < parts.length; i++) {
    const tableXml = parts[i]
    const rows = tableXml.split('<w:tr').slice(1).map((r) =>
      r.split('<w:tc').slice(1).map((c) =>
        (c.match(/<w:t[^>]*>([^<]*)<\/w:t>/g) || []).map((x) => x.replace(/<[^>]+>/g, '')).join(' ').replace(/\s+/g, ' ').trim()
      )
    )
    // The week/day header lives inside the table itself ("14 неделя вторник").
    let week = ''
    let weekday = ''
    for (const row of rows) {
      const md = row.join(' ').replace(/\s+/g, '').match(/(\d{1,2})неделя([а-яё]+)/i)
      if (md) { week = md[1]; weekday = md[2].toLowerCase(); break }
    }
    let header = null
    for (const row of rows) {
      const j = row.join('|')
      if (j.includes('№ пары') || j.includes('группа')) { header = row; break }
    }
    if (!header) continue
    const cols = []
    header.forEach((cell, idx) => { if (cell) cols.push({ idx, label: cell }) })
    const fieldOf = (label) => {
      const l = label.toLowerCase()
      if (l.includes('пары')) return 'pair'
      if (l.includes('группа')) return 'group'
      if (l.includes('каб')) return 'cabinet'
      if (l.includes('примечание')) return 'note'
      if (l.includes('кого заменяем')) return 'replaced'
      if (l.includes('преподавател')) return 'subject'
      return ''
    }
    const hi = rows.indexOf(header)
    for (let r = hi + 1; r < rows.length; r++) {
      const row = rows[r]
      if (!row || !row.some(Boolean)) continue
      const e = { week, weekday }
      for (const c of cols) { const f = fieldOf(c.label); if (f) e[f] = row[c.idx] || '' }
      if (e.group || e.subject || e.pair) entries.push(e)
    }
  }
  return entries
}

function Schedule({ group, onPick }) {
  const [campuses, setCampuses] = useState(null)
  const [q, setQ] = useState('')
  const [week, setWeek] = useState('current')
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState('')
  const [picking, setPicking] = useState(false)
  const [vkDocs, setVkDocs] = useState(null)
  const [vkText, setVkText] = useState('')
  const [vkTitle, setVkTitle] = useState('')
  const [vkBusy, setVkBusy] = useState(false)
  const [vkErr, setVkErr] = useState('')
  const [vkOpen, setVkOpen] = useState(false)
  const [vkChanges, setVkChanges] = useState([])
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const iv = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(iv) }, [])
  // Opening the schedule should land on today, not on Monday. Scroll once per
  // group/week so a later manual scroll is not undone.
  const scrolledFor = useRef('')
  const todayKey = new Date().toLocaleDateString('en-CA')
  useEffect(() => {
    if (!data || !data.length) return
    const key = String((group && group.id) || '') + '|' + week
    if (scrolledFor.current === key) return
    scrolledFor.current = key
    if (week !== 'current') return
    if (!data.some((d) => String(d.date || '').slice(0, 10) === todayKey)) return
    const t = setTimeout(() => {
      // Align the card with the top of the schedule scrollport. scrollIntoView
      // is unreliable here: the app bar can overlay the card and block:'center'
      // hides the day header on tall cards.
      try {
        const sc = document.querySelector('.sched')
        const el = document.getElementById('sched-day-' + todayKey)
        if (!sc || !el) return
        const delta = el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop
        sc.scrollTo({ top: Math.max(0, delta), behavior: 'auto' })
      } catch {}
    }, 120)
    return () => clearTimeout(t)
  }, [data, week, group && group.id, todayKey])

  async function openDoc(doc) {
    if (!doc) return
    setVkTitle(doc.title)
    setVkText('')
    if (doc.ext !== 'docx') { try { window.open(doc.url, '_blank') } catch {}; return }
    setVkBusy(true); setVkErr('')
    try {
      const r = await fetch(WORKER + '/vk/doc?url=' + encodeURIComponent(doc.url))
      if (!r.ok) throw new Error('http ' + r.status)
      const buf = await r.arrayBuffer()
      const text = await docxText(buf)
      if (!text.trim()) throw new Error('empty')
      setVkText(text)
    } catch { setVkErr('Не удалось загрузить документ') }
    setVkBusy(false)
  }

  async function loadTopic() {
    setVkBusy(true); setVkErr('')
    try {
      const r = await fetch(WORKER + '/vk/doc?url=' + encodeURIComponent(VK_TOPIC))
      if (!r.ok) throw new Error('http ' + r.status)
      const html = await r.text()
      const docs = parseVkDocs(html)
      if (!docs.length) throw new Error('none')
      setVkDocs(docs)
      const first = docs.find((d) => d.ext === 'docx') || docs[0]
      if (first) openDoc(first)
      // Parse the changes list (docx) into structured rows for the schedule.
      let changes = []
      const docxDoc = docs.find((d) => d.ext === 'docx')
      if (docxDoc) {
        try {
          const r2 = await fetch(WORKER + '/vk/doc?url=' + encodeURIComponent(docxDoc.url))
          if (r2.ok) { changes = parseVkChanges(await docxXml(await r2.arrayBuffer())); setVkChanges(changes) }
        } catch {}
      }
      lsSetJSON('sched.vk.v1', { at: Date.now(), docs, changes })
    } catch { setVkErr('Не удалось загрузить список изменений') }
    setVkBusy(false)
  }
  useEffect(() => {
    const cached = lsGetJSON('sched.vk.v1')
    if (cached) {
      if (Array.isArray(cached.docs) && cached.docs.length) setVkDocs(cached.docs)
      if (Array.isArray(cached.changes) && cached.changes.length) setVkChanges(cached.changes)
    }
    loadTopic()
  }, [])

  useEffect(() => {
    const cached = lsGetJSON('sched.campuses.v1')
    if (cached && Array.isArray(cached.data)) setCampuses(cached.data)
    let dead = false
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 12000)
    fetch(`${SCHED_API}/colleges/1/campuses`, { signal: ctrl.signal })
      .then((r) => r.json())
      .then((c) => { if (!dead) { const arr = Array.isArray(c) ? c : []; setCampuses(arr); lsSetJSON('sched.campuses.v1', { at: Date.now(), data: arr }) } })
      .catch(() => { if (!dead && !(cached && cached.data)) setCampuses([]) })
      .finally(() => clearTimeout(timer))
    return () => { dead = true; clearTimeout(timer); ctrl.abort() }
  }, [])

  useEffect(() => {
    if (!group) return
    const key = 'sched.v1.' + group.id + '.' + week
    const cached = lsGetJSON(key)
    let dead = false
    let timer = null
    const ctrl = new AbortController()
    if (cached && Array.isArray(cached.data)) { setData(cached.data); setLoading(false); setErr('') }
    else { setLoading(true); setErr(''); setData(null) }
    // The public schedule API sometimes stops answering entirely. Without a
    // timeout the tab would spin forever, so give up after 12 s and show the
    // cached week (or a clear error when there is no cache).
    timer = setTimeout(() => ctrl.abort(), 12000)
    fetch(`${SCHED_API}/groups/${group.id}/schedules?week=${week}`, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('http ' + r.status))))
      .then((d) => { if (!dead) { const arr = Array.isArray(d) ? d : []; setData(arr); setLoading(false); setErr(''); lsSetJSON(key, { at: Date.now(), data: arr }) } })
      .catch(() => { if (!dead && !(cached && cached.data)) { setErr('Расписание сейчас недоступно. Попробуй позже.'); setLoading(false) } })
      .finally(() => clearTimeout(timer))
    return () => { dead = true; clearTimeout(timer); ctrl.abort() }
  }, [group && group.id, week])

  const normGroup = (s) => String(s || '').toUpperCase().replace(/[^A-ZА-Я0-9]/g, '')
  const myGroup = group && group.name ? group.name : ''
  const groupChanges = vkChanges.filter((e) => {
    const a = normGroup(e.group), b = normGroup(myGroup)
    return a && b && (a === b || a.startsWith(b) || b.startsWith(a))
  })

  // Push today's schedule + changes to the home-screen widget (native only).
  useEffect(() => {
    if (!Capacitor.isNativePlatform() || !data || !data.length) return
    try {
      const today = new Date().toDateString()
      const day = data.find((d) => new Date(d.date).toDateString() === today) || { date: new Date().toISOString(), lessons: [] }
      const d = new Date(day.date)
      const wd = d.toLocaleDateString('ru-RU', { weekday: 'long' }).toLowerCase()
      const lessons = [...(day.lessons || [])].sort((a, b) => (a.order || 0) - (b.order || 0))
      const rows = lessons.slice(0, 40).map((l) => {
        const time = l.startTime ? l.startTime.slice(0, 5) + '–' + (l.endTime || '').slice(0, 5) : ''
        const sub = [time, l.teacher, l.cabinet ? 'каб. ' + l.cabinet : ''].filter(Boolean).join(' · ')
        return { n: String(l.order || ''), t: l.title || '—', s: sub, start: toMin(l.startTime) ?? -1, end: toMin(l.endTime) ?? -1 }
      })
      const chg = groupChanges.filter((e) => e.weekday && wd.startsWith(e.weekday))
      const changes = chg.length
        ? '🔔 Изменения:\n' + chg.map((e) => `${e.pair || ''} ${e.subject || ''}${e.cabinet ? ' · каб. ' + e.cabinet : ''}${e.note ? ' · ' + e.note : ''}`.replace(/\s+/g, ' ').trim()).join('\n')
        : ''
      HomeWidget.setSchedule({
        group: myGroup || 'Расписание',
        groupId: group && group.id != null ? String(group.id) : '',
        date: d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', weekday: 'short' }),
        dateKey: d.toLocaleDateString('en-CA'),
        rows,
        changes,
        empty: rows.length ? '' : 'На сегодня пар нет'
      }).catch(() => {})
      if (schedNotifEnabled()) {
        const n = buildScheduleNotif(myGroup, data, vkChanges)
        try { Notif.schedule({ enabled: true, ...n }).catch(() => {}) } catch {}
      }
    } catch {}
  }, [data, vkChanges, myGroup])

  const changesCard = groupChanges.length > 0 ? (
    <div className="chg-card">
      <div className="chg-head">🔔 Изменения для {myGroup}</div>
      {groupChanges.map((e, i) => (
        <div key={i} className="chg-row">
          <span className="chg-pair">{e.pair || ''}</span>
          <div className="chg-body">
            <div className="chg-subject">{e.subject || 'Замена'}</div>
            <div className="chg-meta">
              {e.group ? <span>{e.group}</span> : null}
              {e.cabinet ? <span>каб. {e.cabinet}</span> : null}
              {e.replaced ? <span>вместо {e.replaced}</span> : null}
            </div>
            {e.note ? <div className="chg-note">{e.note}</div> : null}
          </div>
          {(e.week || e.weekday) ? <span className="chg-when">{e.week ? e.week + ' нед.' : ''}{e.weekday ? ' ' + e.weekday : ''}</span> : null}
        </div>
      ))}
    </div>
  ) : null

  const vkCard = (
    <div className="vk-card">
      <button className="vk-head" onClick={() => setVkOpen((v) => !v)}>
        <span className="vk-ico">📄</span>
        <span className="vk-title">Изменения из ВК</span>
        <span className="muted small">{vkBusy ? '…' : vkOpen ? '▲' : '▼'}</span>
      </button>
      {vkOpen && (
        <div className="vk-body">
          {vkErr && <p className="muted small">{vkErr} <button className="link" onClick={loadTopic}>Повторить</button></p>}
          {vkDocs && vkDocs.length > 0 && (
            <div className="vk-list">
              {vkDocs.map((d, i) => (
                <button key={i} className={'vk-doc' + (d.title === vkTitle ? ' on' : '')} onClick={() => openDoc(d)}>
                  <span className="vk-doc-ext">{d.ext.toUpperCase()}</span>
                  <span className="vk-doc-title">{d.title}</span>
                  <span className="muted small">{d.date ? new Date(d.date).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }) : ''}</span>
                </button>
              ))}
            </div>
          )}
          {vkText ? <pre className="vk-text">{vkText}</pre> : (vkBusy ? <div className="sched-empty"><span className="spinner" /> Загружаю…</div> : null)}
        </div>
      )}
    </div>
  )

  const toMin = (s) => { const [h, m] = String(s || '').split(':').map(Number); return Number.isFinite(h) ? h * 60 + (m || 0) : null }
  const nowMin = new Date(now).getHours() * 60 + new Date(now).getMinutes()
  const fmtLeft = (min) => { const m = Math.max(0, Math.round(min)); return m < 60 ? m + ' мин' : Math.floor(m / 60) + ' ч ' + (m % 60) + ' мин' }
  const lessonState = (l, nextStart) => {
    const s = toMin(l.startTime)
    if (s == null) return ''
    const e = toMin(l.endTime) ?? s + 90
    if (nowMin >= s && nowMin < e) return 'now'
    if (s > nowMin) return (nextStart != null && s === nextStart) ? 'next' : ''
    return 'past'
  }
  const dayStatus = (day) => {
    const lessons = [...(day.lessons || [])].sort((a, b) => (a.order || 0) - (b.order || 0))
    let cur = null, next = null
    for (const l of lessons) {
      const s = toMin(l.startTime)
      if (s == null) continue
      const e = toMin(l.endTime) ?? s + 90
      if (nowMin >= s && nowMin < e) cur = { l, e }
      else if (nowMin < s && !next) next = { l, s }
    }
    if (cur) return { kind: 'now', text: `Сейчас идёт: ${cur.l.title || 'пара'}${cur.l.cabinet ? ' · каб. ' + cur.l.cabinet : ''} · до конца ${fmtLeft(cur.e - nowMin)}` }
    if (next) {
      const hadEarlier = lessons.some((l) => { const e = toMin(l.endTime); return e != null && nowMin >= e })
      return { kind: 'break', text: hadEarlier ? `Перемена · до пары ${fmtLeft(next.s - nowMin)}` : `До первой пары · ${fmtLeft(next.s - nowMin)}` }
    }
    if (lessons.length) return { kind: 'done', text: 'Пары на сегодня закончились' }
    return null
  }

  if (!group || picking) {
    const query = q.trim().toLowerCase()
    return (
      <div className="sched">
        {vkCard}
        {changesCard}
        <div className="sched-head">
          <h2>Расписание</h2>
          {group && <button className="link" style={{ marginLeft: 'auto' }} onClick={() => setPicking(false)}>Назад</button>}
        </div>
        <p className="muted small" style={{ marginBottom: 10 }}>Выбери свою группу — расписание подтянется из открытого API колледжа ТКПСТ.</p>
        <input className="field grp-search" placeholder="Поиск группы (например, ИС-24-1)" value={q} onChange={(e) => setQ(e.target.value)} />
        {campuses === null ? (
          <div className="sched-empty"><span className="spinner" /> Загружаю группы…</div>
        ) : campuses.length === 0 ? (
          <div className="sched-empty">Не удалось загрузить список групп. Проверь интернет. <button className="link" onClick={() => setCampuses(null)}>Ещё раз</button></div>
        ) : (
          campuses.map((c) => {
            const gs = (c.groups || []).filter((g) => !query || g.name.toLowerCase().includes(query))
            if (!gs.length) return null
            return (
              <div key={c.campusId}>
                <div className="grp-campus">{c.name}</div>
                {gs.map((g) => (
                  <button
                    key={g.studentGroupId}
                    className={'grp-item' + (group && group.id === g.studentGroupId ? ' on' : '')}
                    onClick={() => { onPick({ id: g.studentGroupId, name: g.name, campus: c.name }); setPicking(false) }}
                  >
                    {g.name}
                  </button>
                ))}
              </div>
            )
          })
        )}
      </div>
    )
  }

  return (
    <div className="sched">
      {vkCard}
      {changesCard}
      <div className="sched-head">
        <div className="grow">
          <h2>Расписание</h2>
          <button className="sched-group-btn" onClick={() => setPicking(true)}>
            <Icon name="users" size={14} /> {group.name} <span className="muted">· сменить</span>
          </button>
        </div>
      </div>
      <div className="sched-week">
        <div className="seg">
          {[['previous', 'Пред.'], ['current', 'Эта неделя'], ['next', 'След.']].map(([v, l]) => (
            <button key={v} className={week === v ? 'on' : ''} onClick={() => setWeek(v)}>{l}</button>
          ))}
        </div>
      </div>
      {loading && <div className="sched-empty"><span className="spinner" /> Загружаю…</div>}
      {err && <div className="sched-empty">{err}</div>}
      {data && !data.length && <div className="sched-empty">На эту неделю занятий нет.</div>}
      {data && data.map((day) => {
        const d = new Date(day.date)
        const today = d.toDateString() === new Date().toDateString()
        const lessons = [...(day.lessons || [])].sort((a, b) => (a.order || 0) - (b.order || 0))
        return (
          <div key={d.toISOString().slice(0, 10)} id={'sched-day-' + String(day.date || '').slice(0, 10)} className={'sched-day' + (today ? ' today' : '')}>
            <div className="sched-day-title">
              <b>{d.toLocaleDateString('ru-RU', { weekday: 'long' })}</b>
              <span>{today ? 'сегодня' : d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}</span>
            </div>
            {today && (() => { const st = dayStatus(day); return st ? <div className={'sched-now ' + st.kind}>{st.text}</div> : null })()}
            {(() => {
              const wd = d.toLocaleDateString('ru-RU', { weekday: 'long' }).toLowerCase()
              const list = groupChanges.filter((e) => e.weekday && (wd.startsWith(e.weekday) || e.weekday.startsWith(wd.slice(0, 5))))
              if (!list.length) return null
              return (
                <div className="chg-day">
                  {list.map((e, i) => (
                    <div key={i} className="chg-day-row">
                      <b>{e.pair || 'замена'}</b> {e.subject}{e.cabinet ? ' · каб. ' + e.cabinet : ''}{e.note ? ' · ' + e.note : ''}
                    </div>
                  ))}
                </div>
              )
            })()}
            {(() => {
              const fs = lessons.map((l) => toMin(l.startTime)).filter((s) => s != null && s > nowMin)
              const nextStart = fs.length ? Math.min(...fs) : null
              return lessons.map((l, i) => {
              const state = today ? lessonState(l, nextStart) : ''
              return (
                <div key={i} className={'sched-lesson' + (today ? ' today' : '') + (state ? ' ' + state : '')}>
                  <div className="sched-num">{l.order || i + 1}</div>
                  <div className="sched-body">
                    <div className="sched-title">
                      {l.title || '—'}
                      {state === 'now' ? <span className="sched-badge now">идёт</span> : state === 'next' ? <span className="sched-badge next">далее</span> : null}
                    </div>
                    <div className="sched-meta">
                      {l.startTime && <span><Icon name="clock" size={12} /> {l.startTime.slice(0, 5)}–{(l.endTime || '').slice(0, 5)}</span>}
                      {l.cabinet && <span><Icon name="location" size={12} /> {l.cabinet}</span>}
                      {l.teacher && <span><Icon name="user" size={12} /> {l.teacher}</span>}
                    </div>
                    {state === 'now' && (() => {
                      const s = toMin(l.startTime), e = toMin(l.endTime)
                      if (s == null || e == null || e <= s) return null
                      const frac = Math.max(0, Math.min(1, (nowMin - s) / (e - s)))
                      const passed = Math.max(0, Math.round(nowMin - s))
                      const left = Math.max(0, Math.round(e - nowMin))
                      return (
                        <div className="sched-progress">
                          <div className="sched-bar"><i style={{ width: (frac * 100).toFixed(1) + '%' }} /></div>
                          <div className="sched-bar-labels">
                            <span>прошло {passed} мин</span>
                            <span className="sched-pct">{Math.round(frac * 100)}%</span>
                            <span>осталось {left} мин</span>
                          </div>
                        </div>
                      )
                    })()}
                    {l.replace && <div className="sched-repl">Замена: {[l.replace.title, l.replace.teacher, l.replace.cabinet].filter(Boolean).join(' · ')}</div>}
                  </div>
                </div>
              )
              })
            })()}
          </div>
        )
      })}
      <p className="muted small center" style={{ marginTop: 14 }}>Данные: OpenScheduleApi · ТКПСТ</p>
    </div>
  )
}

const WMO = (code) => {
  const m = {
    0: ['Ясно', '☀️'], 1: ['Преим. ясно', '🌤️'], 2: ['Переменная облачность', '⛅'], 3: ['Пасмурно', '☁️'],
    45: ['Туман', '🌫️'], 48: ['Изморозь', '🌫️'], 51: ['Морось', '🌦️'], 53: ['Морось', '🌦️'], 55: ['Морось', '🌦️'],
    61: ['Дождь', '🌧️'], 63: ['Дождь', '🌧️'], 65: ['Ливень', '🌧️'], 66: ['Ледяной дождь', '🌧️'], 67: ['Ледяной дождь', '🌧️'],
    71: ['Снег', '🌨️'], 73: ['Снег', '🌨️'], 75: ['Сильный снег', '❄️'], 77: ['Снежная крупа', '🌨️'],
    80: ['Ливни', '🌦️'], 81: ['Ливни', '🌧️'], 82: ['Сильные ливни', '⛈️'], 85: ['Снегопад', '🌨️'], 86: ['Снегопад', '❄️'],
    95: ['Гроза', '⛈️'], 96: ['Гроза с градом', '⛈️'], 99: ['Гроза с градом', '⛈️']
  }
  return m[code] || ['—', '🌡️']
}

// Reverse geocoding is flaky from Russia: ask two providers in parallel and use
// whichever answers first with a real settlement name.
const cleanCity = (s) => String(s || '')
  .replace(/^городской округ\s+/i, '')
  .replace(/^город\s+/i, '')
  .replace(/\s+административный округ.*$/i, '')
  .replace(/\s+муниципальный (район|округ).*$/i, '')
  .replace(/\s+городской округ.*$/i, '')
  .replace(/\s+район.*$/i, '')
  .trim()

async function reverseCity(lat, lon) {
  const ask = async (url, pick, ms) => {
    const c = new AbortController()
    const t = setTimeout(() => c.abort(), ms)
    try {
      const r = await fetch(url, { signal: c.signal })
      if (!r.ok) return ''
      return cleanCity(pick(await r.json()))
    } catch { return '' } finally { clearTimeout(t) }
  }
  const [a, b] = await Promise.all([
    ask('https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=' + lat + '&longitude=' + lon + '&localityLanguage=ru',
      (d) => (/административный округ|муниципальный/i.test(d.locality || '') ? '' : d.locality) || d.city || d.principalSubdivision, 6000),
    ask('https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&addressdetails=1&accept-language=ru&lat=' + lat + '&lon=' + lon,
      (d) => { const a = d.address || {}; return a.city || a.town || a.village || a.municipality || a.county || d.name }, 6000)
  ])
  return a || b
}

function Weather() {
  const [st, setSt] = useState({ status: 'loading' })
  const [tick, setTick] = useState(0)
  const [mode, setMode] = useState('hour')
  const [unit, setUnit] = useState('c')
  useEffect(() => {
    let dead = false
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 15000)
    const load = async (lat, lon, cityOf) => {
      const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + lat + '&longitude=' + lon +
        '&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,surface_pressure,wind_speed_10m,wind_direction_10m' +
        '&hourly=temperature_2m,weather_code,precipitation_probability' +
        '&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max,precipitation_probability_max' +
        '&wind_speed_unit=ms&timezone=auto&forecast_days=5'
      const r = await fetch(url, { signal: ctrl.signal })
      if (!r.ok) throw new Error('wx')
      const d = await r.json()
      if (!dead) setSt({ status: 'ok', city: cityOf(), current: d.current, hourly: d.hourly, daily: d.daily })
    }
    if (!navigator.geolocation) { setSt({ status: 'nogeo' }); return }
    const onOk = async (p) => {
      const lat = p.coords.latitude, lon = p.coords.longitude
      // Show the last known town instantly, then refresh the forecast and the
      // town name independently. A slow geocoder must never hold up the weather.
      const cached = lsGetJSON('ms.wxCity')
      const near = cached && Math.abs((cached.lat || 0) - lat) < 0.6 && Math.abs((cached.lon || 0) - lon) < 0.8
      const cityRef = { name: (near && cached.city) || 'Рядом с вами' }
      try {
        await load(lat, lon, () => cityRef.name)
      } catch { if (!dead) setSt({ status: 'error' }) }
      reverseCity(lat, lon).then((name) => {
        if (dead || !name || name === cityRef.name) return
        cityRef.name = name
        lsSetJSON('ms.wxCity', { lat, lon, city: name })
        setSt((s) => (s.status === 'ok' ? { ...s, city: name } : s))
      }).catch(() => {})
    }
    const onErr = () => { if (!dead) setSt({ status: 'denied' }) }
    const opts = { timeout: 12000, maximumAge: 30 * 60 * 1000 }
    ;(async () => {
      if (Capacitor.isNativePlatform()) { try { await Perms.requestLocation() } catch {} }
      if (!dead) navigator.geolocation.getCurrentPosition(onOk, onErr, opts)
    })()
    return () => { dead = true; clearTimeout(timer); ctrl.abort() }
  }, [tick])

  const conv = (t) => (unit === 'c' ? Math.round(t) : Math.round((t * 9) / 5 + 32))

  if (st.status !== 'ok') {
    return (
      <main className="wx-page wx-page-load">
        {st.status === 'loading' ? <><span className="spinner" /> Определяю погоду…</> : (
          <>
            <div className="wx-err-ico">🌍</div>
            <div className="wx-err-t">{st.status === 'nogeo' ? 'Геолокация недоступна' : st.status === 'denied' ? 'Нет доступа к геолокации' : 'Не удалось загрузить погоду'}</div>
            <button className="btn" onClick={() => setTick((t) => t + 1)}>Повторить</button>
          </>
        )}
      </main>
    )
  }
  const cur = st.current
  const [desc, ico] = WMO(cur.weather_code)
  const hourly = st.hourly || { time: [], temperature_2m: [], weather_code: [], precipitation_probability: [] }
  let ci = hourly.time.indexOf(String(cur.time || '').slice(0, 13) + ':00')
  if (ci < 0) ci = hourly.time.findIndex((t) => t >= String(cur.time || ''))
  if (ci < 0) ci = 0
  const hours = hourly.time.slice(ci, ci + 12).map((t, i) => ({
    t, temp: hourly.temperature_2m[ci + i], code: hourly.weather_code[ci + i], pop: hourly.precipitation_probability[ci + i]
  }))
  const temps = hours.map((h) => h.temp)
  const tmin = Math.min(...temps), tmax = Math.max(...temps)
  const span = Math.max(1, tmax - tmin)
  const W = 300, H = 78
  const pts = hours.map((h, i) => ({
    x: hours.length > 1 ? (i / (hours.length - 1)) * (W - 16) + 8 : W / 2,
    y: H - 16 - ((h.temp - tmin) / span) * (H - 38)
  }))
  const line = pts.map((p) => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' ')
  const days = st.daily?.time || []
  const allMin = Math.min(...days.map((_, i) => st.daily.temperature_2m_min[i]))
  const allMax = Math.max(...days.map((_, i) => st.daily.temperature_2m_max[i]))
  const dspan = Math.max(1, allMax - allMin)
  const dirs = ['С', 'СВ', 'В', 'ЮВ', 'Ю', 'ЮЗ', 'З', 'СЗ']
  const windDir = dirs[Math.round((cur.wind_direction_10m || 0) / 45) % 8]
  const theme = !cur.is_day ? 'night' : (cur.weather_code === 0 ? 'clear' : cur.weather_code <= 2 ? 'partly' : cur.weather_code >= 71 ? 'snow' : cur.weather_code >= 51 ? 'rain' : 'cloudy')

  return (
    <main className={'wx-page ' + theme}>
      <div className="wx-hero">
        <div className="wx-hero-top">
          <div className="wx-city">📍 {st.city}</div>
          <div className="wx-hero-actions">
            <button className="wx-btn" onClick={() => setUnit((u) => (u === 'c' ? 'f' : 'c'))} title="Единицы">{unit === 'c' ? '°C' : '°F'}</button>
            <button className="wx-btn" onClick={() => setTick((t) => t + 1)} title="Обновить"><Icon name="refresh" size={18} /></button>
          </div>
        </div>
        <div className="wx-hero-main">
          <div className="wx-ico big float">{ico}</div>
          <div className="wx-hero-temp">{conv(cur.temperature_2m)}°</div>
        </div>
        <div className="wx-hero-desc">{desc}</div>
        <div className="wx-hero-sub">Ощущается {conv(cur.apparent_temperature)}° · ↑ {conv(st.daily.temperature_2m_max[0])}° ↓ {conv(st.daily.temperature_2m_min[0])}°</div>
      </div>

      <div className="wx-stats">
        <div className="wx-stat"><span>💨</span><b>{Math.round(cur.wind_speed_10m)}</b><i>м/с {windDir}</i></div>
        <div className="wx-stat"><span>💧</span><b>{cur.relative_humidity_2m}%</b><i>влажность</i></div>
        <div className="wx-stat"><span>🌡️</span><b>{Math.round(cur.surface_pressure)}</b><i>гПа</i></div>
        <div className="wx-stat"><span>☀️</span><b>{st.daily.uv_index_max?.[0] != null ? Math.round(st.daily.uv_index_max[0]) : '—'}</b><i>УФ-индекс</i></div>
        <div className="wx-stat"><span>🌧️</span><b>{cur.precipitation != null ? cur.precipitation : 0}</b><i>мм осадки</i></div>
      </div>

      <div className="wx-seg">
        <button className={mode === 'hour' ? 'on' : ''} onClick={() => setMode('hour')}>По часам</button>
        <button className={mode === 'day' ? 'on' : ''} onClick={() => setMode('day')}>По дням</button>
      </div>

      {mode === 'hour' ? (
        <div className="wx-hourly wx-fade">
          <svg viewBox={'0 0 ' + W + ' ' + H} preserveAspectRatio="none" className="wx-graph">
            <defs>
              <linearGradient id="wxg" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" stopColor="#7cc4ff" />
                <stop offset="1" stopColor="#b18cff" />
              </linearGradient>
            </defs>
            <polyline className="wx-line" points={line} fill="none" stroke="url(#wxg)" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
            {pts.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="2.6" fill="#eaf2ff" />)}
          </svg>
          <div className="wx-hours">
            {hours.map((h, i) => {
              const [, ic] = WMO(h.code)
              return (
                <div key={i} className="wx-hour">
                  <span className={'wx-hour-h' + (i === 0 ? ' now' : '')}>{h.t.slice(11, 16)}</span>
                  <span className="wx-hour-ico">{ic}</span>
                  <span className="wx-hour-t">{conv(h.temp)}°</span>
                  {h.pop ? <span className="wx-hour-pop">{h.pop}%</span> : null}
                </div>
              )
            })}
          </div>
        </div>
      ) : (
        <div className="wx-forecast wx-fade">
          {days.map((t, i) => {
            const [, ic] = WMO(st.daily.weather_code[i])
            const dt = new Date(t + 'T12:00:00')
            const lo = st.daily.temperature_2m_min[i], hi = st.daily.temperature_2m_max[i]
            const left = ((lo - allMin) / dspan) * 100
            const width = Math.max(8, ((hi - lo) / dspan) * 100)
            return (
              <div key={t} className="wx-frow">
                <span className="wx-fday">{i === 0 ? 'Сегодня' : dt.toLocaleDateString('ru-RU', { weekday: 'short' })}</span>
                <span className="wx-fico">{ic}</span>
                <span className="wx-fpop">{st.daily.precipitation_probability_max?.[i] ? st.daily.precipitation_probability_max[i] + '%' : ''}</span>
                <span className="wx-flo">{conv(lo)}°</span>
                <span className="wx-bar"><i style={{ left: left + '%', width: width + '%' }} /></span>
                <span className="wx-fhi">{conv(hi)}°</span>
              </div>
            )
          })}
        </div>
      )}

      <div className="wx-sun">
        <span>🌅 Восход {st.daily.sunrise?.[0]?.slice(11, 16)}</span>
        <span>🌇 Закат {st.daily.sunset?.[0]?.slice(11, 16)}</span>
      </div>
    </main>
  )
}

function NewYearBanner({ onClose }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const iv = setInterval(() => { if (document.visibilityState === 'visible') setNow(Date.now()) }, 1000)
    return () => clearInterval(iv)
  }, [])
  const d0 = new Date(now)
  const target = new Date(d0.getFullYear() + 1, 0, 1).getTime()
  const left = Math.max(0, target - now)
  if (left <= 0) return null
  const d = Math.floor(left / 86400000)
  const h = Math.floor((left % 86400000) / 3600000)
  const m = Math.floor((left % 3600000) / 60000)
  const s = Math.floor((left % 60000) / 1000)
  return (
    <div className="ny-banner">
      <span className="ny-emoji">🎄</span>
      <div className="ny-text"><b>До Нового года</b><span>{d} дн {h} ч {m} мин {s} с</span></div>
      <button className="ny-close" onClick={onClose} title="Скрыть"><Icon name="close" size={16} /></button>
    </div>
  )
}

const BRUSH_COLORS = ['#ff3b30', '#ffcc00', '#34c759', '#0a84ff', '#af52de', '#ffffff', '#111111']
const EDITOR_EMOJI = ['😀', '😂', '😍', '😎', '🤔', '😭', '😡', '🔥', '❤️', '👍', '👎', '🎉', '✨', '💩', '🐱', '🍕']

function PhotoEditor({ ed, onCancel, onSend }) {
  const imgRef = useRef(null)
  const canvasRef = useRef(null)
  const drawRef = useRef(null)
  const [rot, setRot] = useState(ed.rot || 0)
  const [filter, setFilter] = useState(ed.filter || 'none')
  const [caption, setCaption] = useState(ed.caption || '')
  const [tool, setTool] = useState('none')
  const [color, setColor] = useState('#ff3b30')
  const [size, setSize] = useState(8)
  const [annos, setAnnos] = useState([])
  const [emoji, setEmoji] = useState('😀')
  const [textVal, setTextVal] = useState('')
  const [dim, setDim] = useState({ w: 0, h: 0 })
  const fcss = (PHOTO_FILTERS.find((x) => x.id === filter) || PHOTO_FILTERS[0]).css

  function sizeCanvas() {
    const img = imgRef.current
    const c = canvasRef.current
    if (!img || !c) return
    const w = img.clientWidth || 0
    const h = img.clientHeight || 0
    if (w && h && (c.width !== w || c.height !== h)) { c.width = w; c.height = h; setDim({ w, h }) }
  }
  useEffect(() => {
    const t = setTimeout(sizeCanvas, 60)
    window.addEventListener('resize', sizeCanvas)
    return () => { clearTimeout(t); window.removeEventListener('resize', sizeCanvas) }
  }, [ed.url])
  useEffect(() => { const t = setTimeout(sizeCanvas, 30); return () => clearTimeout(t) }, [rot])

  useEffect(() => {
    const c = canvasRef.current
    if (!c) return
    const ctx = c.getContext('2d')
    ctx.clearRect(0, 0, c.width, c.height)
    for (const a of annos) {
      if (a.t === 'draw' && a.pts.length) {
        ctx.strokeStyle = a.color; ctx.lineWidth = a.size; ctx.lineJoin = 'round'; ctx.lineCap = 'round'
        ctx.beginPath()
        a.pts.forEach(([u, v], i) => { const x = u * c.width, y = v * c.height; if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y) })
        ctx.stroke()
      } else if (a.t === 'text') {
        ctx.font = `600 ${a.size}px -apple-system, "Segoe UI", Roboto, sans-serif`
        ctx.fillStyle = a.color; ctx.textBaseline = 'top'
        ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = a.size * 0.18
        a.text.split('\n').forEach((line, li) => ctx.fillText(line, a.x * c.width, a.y * c.height + li * a.size))
        ctx.shadowBlur = 0
      } else if (a.t === 'emoji') {
        ctx.font = `${a.size}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
        ctx.fillText(a.e, a.x * c.width, a.y * c.height)
        ctx.textAlign = 'left'
      }
    }
  }, [annos, dim])

  function uv(e) {
    const c = canvasRef.current
    const r = c.getBoundingClientRect()
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2
    const dx = e.clientX - cx, dy = e.clientY - cy
    const a = -(rot * Math.PI) / 180
    const lx = dx * Math.cos(a) - dy * Math.sin(a)
    const ly = dx * Math.sin(a) + dy * Math.cos(a)
    return [Math.max(0, Math.min(1, (lx + c.width / 2) / c.width)), Math.max(0, Math.min(1, (ly + c.height / 2) / c.height))]
  }

  function onDown(e) {
    const c = canvasRef.current
    if (!c) return
    if (tool === 'brush') {
      e.preventDefault()
      try { c.setPointerCapture(e.pointerId) } catch {}
      const [u, v] = uv(e)
      const stroke = { t: 'draw', color, size, pts: [[u, v]] }
      drawRef.current = stroke
      setAnnos((a) => [...a, stroke])
      const ctx = c.getContext('2d')
      ctx.strokeStyle = color; ctx.lineWidth = size; ctx.lineJoin = 'round'; ctx.lineCap = 'round'
      ctx.beginPath(); ctx.moveTo(u * c.width, v * c.height); ctx.lineTo(u * c.width + 0.01, v * c.height + 0.01); ctx.stroke()
    } else if (tool === 'text' && textVal.trim()) {
      const [u, v] = uv(e)
      setAnnos((a) => [...a, { t: 'text', x: u, y: v, text: textVal.trim(), color, size: 26 }])
      setTextVal('')
    } else if (tool === 'emoji') {
      const [u, v] = uv(e)
      setAnnos((a) => [...a, { t: 'emoji', x: u, y: v, e: emoji, size: 44 }])
    }
  }
  function onMove(e) {
    if (tool !== 'brush' || !drawRef.current) return
    e.preventDefault()
    const c = canvasRef.current
    const [u, v] = uv(e)
    drawRef.current.pts.push([u, v])
    const ctx = c.getContext('2d')
    ctx.strokeStyle = color; ctx.lineWidth = size; ctx.lineJoin = 'round'; ctx.lineCap = 'round'
    ctx.lineTo(u * c.width, v * c.height); ctx.stroke()
  }
  function onUp() { drawRef.current = null }

  const canSend = !!(annos.length || rot !== (ed.rot || 0) || filter !== 'none' || caption.trim())

  return (
    <div className="editor">
      <div className="editor-top">
        <button className="icon" onClick={onCancel}><Icon name="close" size={20} /></button>
        <span className="editor-title">Редактор</span>
        <button className="btn small" onClick={() => onSend({ rot, filter, caption, annos, displayW: dim.w })}>Отправить</button>
      </div>
      <div className="editor-stage">
        <div className="editor-canvas-wrap" style={{ transform: `rotate(${rot}deg)` }}>
          <img ref={imgRef} src={ed.url} alt="" onLoad={sizeCanvas} style={{ filter: fcss }} draggable={false} />
          <canvas
            ref={canvasRef}
            className={'editor-canvas' + (tool !== 'none' ? ' active' : '')}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
          />
        </div>
      </div>

      <div className="editor-tools">
        <button className={'tool-btn' + (tool === 'brush' ? ' on' : '')} onClick={() => setTool(tool === 'brush' ? 'none' : 'brush')}><Icon name="edit" size={20} /></button>
        <button className={'tool-btn' + (tool === 'text' ? ' on' : '')} onClick={() => setTool(tool === 'text' ? 'none' : 'text')}><Icon name="transcribe" size={20} /></button>
        <button className={'tool-btn' + (tool === 'emoji' ? ' on' : '')} onClick={() => setTool(tool === 'emoji' ? 'none' : 'emoji')}><Icon name="smile" size={20} /></button>
        <button className="tool-btn" onClick={() => setRot((r) => (r + 90) % 360)} title="Повернуть"><Icon name="flip" size={20} /></button>
        <button className="tool-btn" disabled={!annos.length} onClick={() => setAnnos((a) => a.slice(0, -1))} title="Отменить"><Icon name="reply" size={20} /></button>
        <button className="tool-btn" disabled={!annos.length} onClick={() => setAnnos([])} title="Очистить"><Icon name="trash" size={20} /></button>
      </div>

      {tool === 'brush' && (
        <div className="editor-opt">
          <div className="swatches">
            {BRUSH_COLORS.map((c) => (
              <button key={c} className={'swatch' + (color === c ? ' on' : '')} style={{ background: c }} onClick={() => setColor(c)} />
            ))}
          </div>
          <input type="range" min="3" max="26" value={size} onChange={(e) => setSize(Number(e.target.value))} />
        </div>
      )}
      {tool === 'text' && (
        <div className="editor-opt">
          <input className="field" placeholder="Текст — потом ткни на фото" value={textVal} onChange={(e) => setTextVal(e.target.value)} />
          <div className="swatches">
            {BRUSH_COLORS.map((c) => (
              <button key={c} className={'swatch' + (color === c ? ' on' : '')} style={{ background: c }} onClick={() => setColor(c)} />
            ))}
          </div>
        </div>
      )}
      {tool === 'emoji' && (
        <div className="editor-opt">
          <div className="emoji-row">
            {EDITOR_EMOJI.map((e) => (
              <button key={e} className={'emoji-btn' + (emoji === e ? ' on' : '')} onClick={() => setEmoji(e)}>{e}</button>
            ))}
          </div>
        </div>
      )}

      <div className="editor-filters">
        {PHOTO_FILTERS.map((f) => (
          <button key={f.id} className={`chip ${filter === f.id ? 'active' : ''}`} onClick={() => setFilter(f.id)}>{f.name}</button>
        ))}
      </div>
      <div className="editor-bottom">
        <input className="field" placeholder="Подпись к фото" value={caption} onChange={(e) => setCaption(e.target.value)} />
      </div>
    </div>
  )
}

function Dice({ v }) {
  const n = Math.max(1, Math.min(6, Number(v) || 1))
  const dots = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] }[n]
  return (
    <div className="dice" aria-label={'кубик ' + n}>
      {Array.from({ length: 9 }).map((_, i) => <span key={i} className={dots.includes(i) ? 'on' : ''} />)}
    </div>
  )
}

function GeoItem({ at }) {
  const z = 15
  const n = Math.pow(2, z)
  const fx = (at.lng + 180) / 360 * n
  const fy = (1 - Math.log(Math.tan((at.lat * Math.PI) / 180) + 1 / Math.cos((at.lat * Math.PI) / 180)) / Math.PI) / 2 * n
  const tx = Math.floor(fx)
  const ty = Math.floor(fy)
  const src = `https://tile.openstreetmap.org/${z}/${tx}/${ty}.png`
  const open = () => { try { window.open(`https://www.openstreetmap.org/?mlat=${at.lat}&mlon=${at.lng}#map=${z}/${at.lat}/${at.lng}`, '_blank') } catch {} }
  return (
    <button className="geo" onClick={open}>
      <img src={src} alt="" loading="lazy" />
      <span className="geo-pin" style={{ left: (fx - tx) * 100 + '%', top: (fy - ty) * 100 + '%' }}>
        <Icon name="location" size={28} />
      </span>
      <span className="geo-meta"><Icon name="location" size={13} /> {at.acc ? '±' + at.acc + ' м' : 'Местоположение'}</span>
    </button>
  )
}

function VideoNote({ at, sk, onExpand }) {
  const [url, setUrl] = useState('')
  const [playing, setPlaying] = useState(false)
  const ref = useRef(null)
  const vref = useRef(null)
  useEffect(() => {
    if (at.url) { setUrl(at.url); return }
    if (!sk) return
    let dead = false
    mediaUrl(at, sk).then((u) => { if (!dead) setUrl(u) }).catch(() => {})
    return () => { dead = true }
  }, [sk, at.path, at.url])
  useEffect(() => {
    const v = vref.current
    if (!v || !url) return
    v.muted = true
    const p = v.play()
    if (p?.catch) p.catch(() => {})
  }, [url])
  const open = () => {
    if (!onExpand) return
    const r = ref.current?.getBoundingClientRect()
    onExpand(at, r || null)
  }
  return (
    <div className={'videonote' + (playing ? ' playing' : '')} ref={ref} onClick={open}>
      {url ? (
        <video
          ref={vref}
          src={url}
          playsInline
          autoPlay
          muted
          loop
          preload="auto"
          disablePictureInPicture
          onPlaying={() => setPlaying(true)}
        />
      ) : <div className="media-load">…</div>}
      {url && !playing ? <span className="vn-play"><Icon name="play" size={26} /></span> : null}
      <span className="vn-badge"><Icon name="volume-off" size={13} /></span>
      {at.dur ? <span className="vn-time">{mmss(at.dur)}</span> : null}
    </div>
  )
}

// Preview used while recording and before sending a video note.
// Native media controls are hidden (they caused the stretched play triangle);
// playback is started explicitly and can be paused by tapping the circle.
function VnotePreview({ stream, src }) {
  const ref = useRef(null)
  const [paused, setPaused] = useState(false)
  useEffect(() => {
    const v = ref.current
    if (!v) return
    if (stream) {
      v.srcObject = stream
      v.muted = true
    } else if (src) {
      v.srcObject = null
      v.src = src
      v.muted = false
    }
    const onPlay = () => setPaused(false)
    const onPause = () => setPaused(true)
    v.addEventListener('play', onPlay)
    v.addEventListener('pause', onPause)
    const p = v.play()
    if (p?.catch) p.catch(() => setPaused(true))
    return () => {
      v.removeEventListener('play', onPlay)
      v.removeEventListener('pause', onPause)
      try { v.pause() } catch {}
    }
  }, [stream, src])
  const toggle = () => {
    if (!src) return
    const v = ref.current
    if (!v) return
    if (v.paused) v.play().catch(() => {})
    else v.pause()
  }
  return (
    <>
      <video ref={ref} playsInline autoPlay preload="auto" disablePictureInPicture onClick={toggle} />
      {!stream && paused ? <span className="vn-play"><Icon name="play" size={30} /></span> : null}
    </>
  )
}

function VnZoom({ at, rect, sk, onClose }) {
  const [url, setUrl] = useState('')
  const [on, setOn] = useState(false)
  useEffect(() => {
    if (at.url) { setUrl(at.url); return }
    if (!sk) return
    let dead = false
    mediaUrl(at, sk).then((u) => { if (!dead) setUrl(u) }).catch(() => {})
    return () => { dead = true }
  }, [sk, at.path, at.url])
  useEffect(() => { const t = setTimeout(() => setOn(true), 24); return () => clearTimeout(t) }, [])
  const vw = window.innerWidth
  const vh = window.innerHeight
  const size = Math.min(vw * 0.82, vh * 0.62, 440)
  const cx = vw / 2
  const cy = vh / 2
  const r = rect || { left: cx - 110, top: cy - 110, width: 220, height: 220 }
  const sc = Math.max(0.2, r.width / size)
  const dx = r.left + r.width / 2 - cx
  const dy = r.top + r.height / 2 - cy
  const style = on
    ? { transform: 'translate(0,0) scale(1)' }
    : { transform: `translate(${dx}px, ${dy}px) scale(${sc})` }
  return (
    <div className="vn-zoom" onClick={onClose}>
      <div className={'vn-zoom-bg' + (on ? ' on' : '')} />
      <div className="vn-zoom-inner" style={{ width: size, height: size, ...style }} onClick={(e) => e.stopPropagation()}>
        {url ? <VideoPlayer url={url} autoPlay loop bare /> : <span className="spinner" />}
      </div>
      <button className="vn-viewer-close" onClick={onClose}><Icon name="close" size={24} /></button>
    </div>
  )
}

function VnViewer({ at, sk, onClose }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    if (at.url) { setUrl(at.url); return }
    if (!sk) return
    let dead = false
    mediaUrl(at, sk).then((u) => { if (!dead) setUrl(u) }).catch(() => {})
    return () => { dead = true }
  }, [sk, at.path, at.url])
  return (
    <div className="vn-viewer" onClick={onClose}>
      <div className="vn-viewer-inner" onClick={(e) => e.stopPropagation()}>
        {url ? <VideoPlayer url={url} autoPlay loop bare /> : <span className="spinner" />}
      </div>
      <button className="vn-viewer-close" onClick={onClose}><Icon name="close" size={24} /></button>
    </div>
  )
}

function VideoPlayer({ url, trim, muted: initMuted, autoPlay, loop, bare }) {
  const ref = useRef(null)
  const [playing, setPlaying] = useState(false)
  const [prog, setProg] = useState(0)
  const [dur, setDur] = useState(0)
  const [muted, setMuted] = useState(!!initMuted)
  const [idle, setIdle] = useState(false)
  const idleRef = useRef(null)
  const t0 = trim ? trim[0] : 0
  const t1 = trim ? trim[1] : 0
  const span = t1 > t0 ? t1 - t0 : 0
  const bump = () => {
    setIdle(false)
    clearTimeout(idleRef.current)
    idleRef.current = setTimeout(() => setIdle((v) => (ref.current && !ref.current.paused ? true : v)), 2800)
  }
  const toggle = () => {
    const v = ref.current
    if (!v) return
    if (v.paused) { if (span && (v.currentTime < t0 || v.currentTime >= t1)) v.currentTime = t0; v.play().catch(() => {}); setPlaying(true) } else { v.pause(); setPlaying(false) }
    bump()
  }
  const seek = (e) => {
    const v = ref.current
    if (!v || !dur) return
    const r = e.currentTarget.getBoundingClientRect()
    const p = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))
    v.currentTime = span ? t0 + p * span : p * dur
    setProg(p)
    bump()
  }
  const fs = () => {
    const v = ref.current
    if (!v) return
    try {
      if (v.webkitEnterFullscreen) v.webkitEnterFullscreen()
      else if (v.requestFullscreen) v.requestFullscreen()
      else if (v.webkitRequestFullscreen) v.webkitRequestFullscreen()
    } catch {}
  }
  const total = span || dur || 0
  return (
    <div className={'player' + (idle && playing ? ' idle' : '') + (bare ? ' bare' : '')} onMouseMove={bump} onTouchStart={bump}>
      <video
        ref={ref}
        src={url}
        playsInline
        preload="metadata"
        autoPlay={autoPlay}
        loop={loop}
        muted={muted}
        onLoadedMetadata={(e) => { const v = e.currentTarget; setDur(v.duration || 0); if (span) { try { v.currentTime = t0 } catch {} } }}
        onTimeUpdate={(e) => {
          const v = e.currentTarget
          if (span) {
            if (v.currentTime >= t1) { v.currentTime = t0 }
            setProg(Math.max(0, Math.min(1, (v.currentTime - t0) / span)))
          } else if (dur) setProg(v.currentTime / dur)
        }}
        onPlay={() => { setPlaying(true); bump() }}
        onPause={() => { setPlaying(false); setIdle(false) }}
        onEnded={() => { setPlaying(false); setIdle(false); setProg(0) }}
        onClick={toggle}
      />
      {!playing && <span className="player-big"><Icon name="play" size={30} /></span>}
      {!bare && (
      <div className="player-ctl">
        <button type="button" onClick={toggle}>{playing ? <Icon name="pause" size={20} /> : <Icon name="play" size={20} />}</button>
        <div className="player-seek" onClick={seek}><i style={{ width: prog * 100 + '%' }} /></div>
        <span className="player-time">{total ? mmss(Math.floor(total * prog)) + ' / ' + mmss(Math.floor(total)) : '— / —'}</span>
        <button type="button" onClick={() => { const v = ref.current; if (v) { v.muted = !v.muted; setMuted(v.muted) } }}>{muted ? <Icon name="volume-off" size={19} /> : <Icon name="volume" size={19} />}</button>
        <button type="button" onClick={fs}><Icon name="fullscreen" size={19} /></button>
      </div>
      )}
    </div>
  )
}

function MediaItem({ at, sk, onPhoto, onVnote }) {
  const [url, setUrl] = useState('')
  const [err, setErr] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const need = at.kind === 'photo' || at.kind === 'sticker' || (at.kind === 'video' && expanded) || (at.kind === 'file' && expanded)

  useEffect(() => {
    if (!need || !sk || url) return
    let dead = false
    mediaUrl(at, sk).then((u) => { if (!dead) setUrl(u) }).catch(() => { if (!dead) setErr(true) })
    return () => { dead = true }
  }, [need, sk, at.path, url])

  useEffect(() => {
    if (at.kind === 'file' && expanded && url) {
      const a = document.createElement('a')
      a.href = url
      a.download = at.name || 'file'
      document.body.appendChild(a)
      a.click()
      a.remove()
    }
  }, [at.kind, expanded, url, at.name])

  if (at.kind === 'photo') {
    return (
      <div className="media photo" style={at.w && at.h ? { aspectRatio: at.w + ' / ' + at.h } : undefined}>
        {url ? <img src={url} alt="" onClick={() => onPhoto && onPhoto(url)} /> : <div className="media-load">{err ? 'Ошибка' : 'Загрузка…'}</div>}
        {err && <div className="media-err">не удалось загрузить</div>}
      </div>
    )
  }

  if (at.kind === 'sticker') {
    return (
      <div className="media sticker-media">
        {url ? <img src={url} alt="" onClick={() => onPhoto && onPhoto(url)} /> : <div className="media-load">{err ? 'Ошибка' : '…'}</div>}
      </div>
    )
  }

  if (at.kind === 'videonote') return <VideoNote at={at} sk={sk} onExpand={onVnote} />
  if (at.kind === 'geo') return <GeoItem at={at} />
  if (at.kind === 'dice') return <div className="media dice-media"><Dice v={at.v} /></div>

  if (at.kind === 'voice') return <Voice at={at} sk={sk} />

  if (at.kind === 'video') {
    return (
      <div className="media video">
        {url ? (
          <VideoPlayer url={url} trim={at.trim} muted={at.muted} />
        ) : at.poster ? (
          <button className="video-poster" onClick={() => setExpanded(true)}>
            <img src={at.poster} alt="" />
            <span className="vp-play"><Icon name="play" size={26} /></span>
            <span className="vp-meta">{at.dur ? mmss(Math.round(at.dur)) + ' · ' : ''}{at.size ? humanSize(at.size) : ''}</span>
          </button>
        ) : (
          <button className="file-btn" onClick={() => setExpanded(true)}>
            <span className="file-ico"><Icon name="play" size={18} /></span>
            <span>Видео{at.size ? ' · ' + humanSize(at.size) : ''}</span>
          </button>
        )}
        {err && <div className="media-err">не удалось загрузить</div>}
      </div>
    )
  }

  return (
    <button className="file-btn" onClick={() => setExpanded(true)}>
      <span className="file-ico"><Icon name="file" size={20} /></span>
      <span className="file-name">{at.name || 'Файл'}</span>
      <span className="muted small">{humanSize(at.size)}</span>
      {expanded && !url && !err && <span className="muted small">…</span>}
    </button>
  )
}

// The message list is the heaviest part of the chat screen. Every row is
// memoised individually, so a new message, a reaction or a presence tick only
// re-renders the rows whose data actually changed. Typing in the composer no
// longer reconciles the whole history at all.
const MessageRow = memo(function MessageRow({
  m, prev, next, own, readOk, highlight, noAnim, isSticker,
  reactionsFor, transFor, trsFor, burst, sk, api, touchRef, lpRef, lastTapRef
}) {
  const grouped = prev && prev.pub === m.pub && (m.at - prev.at) < 5 * 60 * 1000
  const tail = !next || next.pub !== m.pub || (next.at - m.at) > 5 * 60 * 1000
  const newDay = !prev || new Date(prev.at).toDateString() !== new Date(m.at).toDateString()
  return (
    <div id={'m-' + m.id}>
      {newDay && <div className="day">{dayLabel(m.at)}</div>}
      <div
        className={'msg ' + (own ? 'own ' : '') + (grouped ? 'grouped ' : '') + (tail ? 'tail ' : '') + (highlight ? 'highlight ' : '') + (noAnim ? 'no-anim' : '')}
        onContextMenu={(e) => { e.preventDefault(); api.current.setSheet(m) }}
        onDoubleClick={() => { const cur = reactionsFor?.['❤️']?.mine; api.current.react(m, cur ? '' : '❤️'); if (!cur) api.current.burstHeart(m.id) }}
        onTouchStart={(e) => {
          const t = e.touches[0]
          touchRef.current = { x: t.clientX, y: t.clientY, moved: false, replied: false, m }
          clearTimeout(lpRef.current)
          lpRef.current = setTimeout(() => {
            if (touchRef.current && !touchRef.current.moved) { api.current.setSheet(m); api.current.sfx('tap'); navigator.vibrate?.(12) }
          }, 480)
        }}
        onTouchMove={(e) => {
          const t = touchRef.current
          if (!t) return
          const dx = e.touches[0].clientX - t.x
          const dy = e.touches[0].clientY - t.y
          if (Math.abs(dx) > 14 || Math.abs(dy) > 14) { t.moved = true; clearTimeout(lpRef.current) }
          if (dx > 64 && Math.abs(dy) < 50 && !t.replied) {
            t.replied = true
            clearTimeout(lpRef.current)
            api.current.setReplyTo(m)
            api.current.sfx('pop')
            navigator.vibrate?.(10)
          }
        }}
        onTouchCancel={() => { clearTimeout(lpRef.current); touchRef.current = null }}
        onTouchEnd={() => {
          clearTimeout(lpRef.current)
          touchRef.current = null
        }}
      >
        {!own && !grouped && <div className="msg-name">{m.n || short(m.pub)}</div>}
        <div className={'bubble ' + (m.a?.length ? 'has-media ' : '') + (isSticker ? 'sticker-bubble ' : '') + (m.a?.some((x) => x.kind === 'videonote') ? 'has-vnote' : '')} onClick={() => {
          if (own && m.failed) { api.current.retryMsg(m); return }
          const now = Date.now()
          if (lastTapRef.current.id === m.id && now - lastTapRef.current.t < 700) {
            lastTapRef.current = { id: '', t: 0 }
            const cur = reactionsFor?.['❤️']?.mine
            api.current.react(m, cur ? '' : '❤️')
            if (!cur) api.current.burstHeart(m.id)
          } else {
            lastTapRef.current = { id: m.id, t: now }
          }
        }}>
          {m.st ? <div className="sticker">{m.st}</div> : null}
          {m.sr && (
            <div className="quote quote-story" onClick={() => api.current.openStoryRef(m.sr)}>
              <div className="quote-author"><Icon name="play" size={11} /> История{m.sr.n ? ' · ' + m.sr.n : ''}</div>
              <div className="quote-text">{m.sr.x || (m.sr.k === 'video' ? 'Видео из истории' : m.sr.k ? 'Фото из истории' : 'История')}</div>
            </div>
          )}
          {m.r && (
            <div className="quote" onClick={() => { api.current.setHighlightId(m.r.id); document.getElementById('m-' + m.r.id)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); setTimeout(() => api.current.setHighlightId(''), 1300) }}>
              <div className="quote-author">{m.r.n || 'сообщение'}</div>
              <div className="quote-text">{m.r.x || (m.r.k ? 'вложение' : '')}</div>
            </div>
          )}
          {m.a?.length > 0 && (
            <div className={'attachments' + (m.a.length > 1 ? ' grid' : '')}>
              {m.a.map((at, k) => <MediaItem key={k} at={at} sk={sk} onPhoto={api.current.setViewer} onVnote={(a, r) => api.current.setVnZoom({ at: a, rect: r })} />)}
            </div>
          )}
          {m.fwd ? <div className="fwd">Переслано от {m.fwd.n || 'пользователя'}</div> : null}
          {m.x ? <TextWithLinks text={m.x} /> : null}
          {transFor && (
            <div className="msg-trans">
              {transFor.loading
                ? <span className="muted small">Перевожу…</span>
                : transFor.error
                  ? <span className="muted small">Не удалось перевести</span>
                  : (
                    <>
                      <div className="msg-trans-text">{transFor.text}</div>
                      <div className="msg-trans-src">перевод{transFor.from && LANG_NAMES[transFor.from] ? ' с ' + LANG_NAMES[transFor.from] : ''}</div>
                    </>
                  )}
            </div>
          )}
          {trsFor && (
            <div className="msg-trans">
              {trsFor.loading
                ? <span className="muted small">Распознаю…</span>
                : trsFor.error
                  ? <span className="muted small">Не удалось распознать</span>
                  : (
                    <>
                      <div className="msg-trans-text">{trsFor.text || '(пусто)'}</div>
                      <div className="msg-trans-src">расшифровка</div>
                    </>
                  )}
            </div>
          )}
          <span className="meta">{fmtTime(m.at)}{m.edited ? ' · изм.' : ''}{own ? (m.sent ? (readOk ? <Icon name="check-double" size={15} /> : <Icon name="check" size={15} />) : m.failed ? <Icon name="alert" size={14} /> : <Icon name="clock" size={14} />) : ''}</span>
          {burst ? <span key={burst} className="heart-burst">❤️</span> : null}
        </div>
        {reactionsFor && (
          <div className="reactions">
            {Object.entries(reactionsFor).map(([e, v]) => (
              <button key={e} className={'react' + (v.mine ? ' mine' : '')} onClick={() => api.current.react(m, v.mine ? '' : e)}>
                {e}{v.count > 1 ? ' ' + v.count : ''}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
})

const MessageList = memo(function MessageList({
  messages, pub, sk, highlightId, openedAtRef, noAnimRef, maxReadIdx,
  reactions, trans, trs, bursts, api, touchRef, lpRef, lastTapRef
}) {
  return messages.map((m, i) => (
    <MessageRow
      key={m.id}
      m={m}
      prev={messages[i - 1]}
      next={messages[i + 1]}
      own={m.pub === pub}
      readOk={i <= maxReadIdx}
      highlight={highlightId === m.id}
      noAnim={!((m.at || 0) > openedAtRef.current - 2000) || noAnimRef.current.has(m.id)}
      isSticker={!!(m.st || (m.a?.length === 1 && (m.a[0]?.kind === 'sticker' || m.a[0]?.kind === 'videonote')))}
      reactionsFor={reactions[m.id]}
      transFor={trans[m.id]}
      trsFor={trs[m.id]}
      burst={bursts[m.id]}
      sk={sk}
      api={api}
      touchRef={touchRef}
      lpRef={lpRef}
      lastTapRef={lastTapRef}
    />
  ))
})

export default function App() {
  const [db, setDb] = useState(() => normalize(load()) || { sk: null, name: '', username: '', login: '', email: '', chats: [], msgs: {}, outbox: [], unread: {}, hidden: [], blocked: [], games: {}, ratings: {}, avatars: {}, avatar: null, sound: true, notify: true, drafts: {}, stories: [], storySeen: {}, theme: 'dark', accent: 'blue', fontScale: 'normal', bubbleStyle: 'classic' })
  const [view, setView] = useState('list')
  // Count is used by several scroll effects as a dependency. Computing it once
  // avoids allocating an array of every message id on each render.
  const msgsCount = useMemo(() => Object.keys(db.msgs).length, [db.msgs])
  const [tab, setTab] = useState('chats')
  const tabbarRef = useRef(null)
  // Two extra destinations since Watch Party arrived, so the bar scrolls on
  // narrow phones. Centre the active tab inside the bar itself — never call
  // scrollIntoView here, it also scrolls the whole page sideways.
  useEffect(() => {
    const nav = tabbarRef.current
    const el = nav?.querySelector('button.on')
    if (!nav || !el) return
    if (nav.scrollWidth <= nav.clientWidth + 1) return
    const left = el.offsetLeft - (nav.clientWidth - el.offsetWidth) / 2
    try { nav.scrollTo({ left: Math.max(0, left), behavior: 'smooth' }) } catch { nav.scrollLeft = Math.max(0, left) }
  }, [tab])
  // A Watch Party invite is a normal link (?watch=ID&i=token). Open the tab
  // directly so a shared room link does not land on the chat list first.
  useEffect(() => {
    try {
      const sp = new URLSearchParams(location.search)
      const hash = location.hash.replace(/^#/, '')
      const hp = hash ? new URLSearchParams(hash) : null
      if (sp.get('watch') || (hp && hp.get('watch'))) setTab('watch')
    } catch {}
  }, [])
  const [updateInfo, setUpdateInfo] = useState(null)
  const [changelog, setChangelog] = useState(null)
  const [schedFull, setSchedFull] = useState(() => loadSchedCache())
  const [alarmRing, setAlarmRing] = useState(null)
  const [alarmPerm, setAlarmPerm] = useState(null)
  const [alarmDraft, setAlarmDraft] = useState(null)
  const [alarmSoundBusy, setAlarmSoundBusy] = useState(false)
  const alarmSoundRef = useRef(null)
  const alarmSyncRef = useRef('')
  const alarmDaysRef = useRef([])
  // Two separate sets, because dismissing a whole chain and postponing one
  // occurrence behave differently: dismiss must silence every follow-up ring,
  // while snooze only hides the occurrence that just played and lets the
  // native copy (same baseId) wake the person again later.
  const stoppedChainRef = useRef(new Set())
  const dismissedRingRef = useRef(new Set())
  async function openChangelog() {
    setModal('changelog')
    if (changelog) return
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 8000)
      const r = await fetch(WORKER + '/changelog.json?cb=' + Date.now(), { signal: ctrl.signal })
      clearTimeout(timer)
      if (!r.ok) return
      const d = await r.json()
      if (d && Array.isArray(d.items) && d.items.length) setChangelog(d.items)
    } catch {}
  }
  const [themeDraft, setThemeDraft] = useState(null)
  const [teColorMode, setTeColorMode] = useState('hex')
  const [teImport, setTeImport] = useState('')
  const openSettingsPage = (id) => {
    setSettingsPage(id)
    requestAnimationFrame(() => {
      const el = document.querySelector('.sheet')
      if (el) el.scrollTop = 0
    })
  }
  const [styleIO, setStyleIO] = useState('')
  const enableSunset = () => {
    setDb((s) => ({ ...s, autoMode: 'sunset' }))
    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (p) => setDb((s) => ({ ...s, geo: { lat: p.coords.latitude, lon: p.coords.longitude } })),
        () => flash('Геолокация недоступна — закат считаю по Тюмени'),
        { timeout: 6000, maximumAge: 86400000 }
      )
    }
  }
  const LOOK_KEYS = ['theme', 'accent', 'fontScale', 'bubbleStyle', 'msgRadius', 'msgWidth', 'msgGap', 'glow', 'animations', 'wallpaper', 'wallpaperId', 'wallpaperCustom', 'wallpaperDim', 'wallpaperAnim', 'autoStart', 'autoEnd', 'autoMode', 'customThemes', 'fontFamily', 'msgWeight', 'emojiStatus', 'sendEffect', 'chatPreview', 'chatStyles', 'profileBg', 'avatarAnim']
  const exportLook = () => {
    const data = Object.fromEntries(LOOK_KEYS.map((k) => [k, db[k]]))
    const json = JSON.stringify(data, null, 2)
    setStyleIO(json)
    copy(json)
    flash('Оформление скопировано в буфер')
  }
  const importLook = () => {
    try {
      const raw = JSON.parse(styleIO)
      const picked = Object.fromEntries(LOOK_KEYS.filter((k) => raw[k] !== undefined).map((k) => [k, raw[k]]))
      setDb((s) => normalize({ ...s, ...picked }))
      setStyleIO('')
      setModal(null)
      flash('Оформление загружено')
    } catch { flash('Не получилось прочитать JSON') }
  }
  const openThemeEditor = (theme) => {
    const acc = /^#[0-9a-f]{6}$/i.test(db.accent || '')
      ? { a: db.accent, b: lightenHex(db.accent, 0.22) }
      : (ACCENTS.find((x) => x.id === (db.accent || 'blue')) || ACCENTS[0])
    setThemeDraft(theme
      ? { ...theme }
      : { id: 'th' + Date.now().toString(36), name: 'Моя тема', bg: '#0d1626', ink: '#eef4ff', glow1: acc.a, glow2: acc.b, mode: 'dark', gradient: false, bg2: '#1b2b52', angle: 165 })
    setTeColorMode('hex')
    setTeImport('')
    setModal('themeEditor')
  }
  const cleanTheme = (t) => {
    if (!t || typeof t !== 'object') return null
    const hex = (v, fb) => /^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v).toLowerCase() : fb
    return {
      id: String(t.id || 'th' + Date.now().toString(36)).replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'th' + Date.now().toString(36),
      name: String(t.name || 'Импортированная тема').trim().slice(0, 24) || 'Импортированная тема',
      bg: hex(t.bg, '#0d1626'),
      ink: hex(t.ink, '#eef4ff'),
      glow1: hex(t.glow1, '#3b82f6'),
      glow2: hex(t.glow2, '#8b5cf6'),
      mode: t.mode === 'light' ? 'light' : 'dark',
      gradient: t.gradient === true,
      bg2: hex(t.bg2, '#1b2b52'),
      angle: Math.min(360, Math.max(0, Number(t.angle) || 165))
    }
  }
  const exportTheme = () => {
    if (!themeDraft) return
    const data = cleanTheme(themeDraft)
    copy(JSON.stringify({ cornTheme: 1, ...data }, null, 2))
    flash('Тема скопирована в буфер')
  }
  const importTheme = () => {
    try {
      const raw = JSON.parse(teImport)
      const t = cleanTheme(raw && raw.cornTheme ? raw : raw)
      if (!t) { flash('Не похоже на тему CornGram'); return }
      t.id = 'th' + Date.now().toString(36)
      setThemeDraft(t)
      setTeImport('')
      flash('Тема загружена в редактор')
    } catch { flash('Не получилось прочитать JSON') }
  }
  const saveTheme = () => {
    if (!themeDraft) return
    const t = { ...themeDraft, name: String(themeDraft.name || '').trim().slice(0, 24) || 'Моя тема' }
    setDb((s) => ({ ...s, customThemes: [...(s.customThemes || []).filter((x) => x.id !== t.id), t], theme: 'user:' + t.id }))
    setThemeDraft(null)
    setModal(null)
    flash('Тема сохранена')
  }
  const deleteTheme = (id) => {
    setDb((s) => ({ ...s, customThemes: (s.customThemes || []).filter((t) => t.id !== id), theme: s.theme === 'user:' + id ? 'dark' : s.theme }))
  }
  async function uploadWallpaper(e) {
    const f = e.target.files && e.target.files[0]
    try { e.target.value = '' } catch {}
    if (!f) return
    try {
      const { blob } = await compressImage(f, 1440, 0.7)
      if (!blob) { flash('Не удалось обработать фото'); return }
      if (blob.size > 1.5 * 1024 * 1024) { flash('Фото слишком большое — выбери поменьше'); return }
      const data = await new Promise((resolve, reject) => {
        const r = new FileReader()
        r.onload = () => resolve(String(r.result || ''))
        r.onerror = reject
        r.readAsDataURL(blob)
      })
      if (!data) return
      setDb((s) => ({ ...s, wallpaperId: 'custom', wallpaperCustom: data, wallpaper: true }))
      setModal(null)
      flash('Обои установлены')
    } catch { flash('Не удалось загрузить фото') }
  }
  const [activeId, setActiveId] = useState(null)
  const [modal, setModal] = useState(null)
  // Settings are split into Telegram-style sub-screens; null means the main list.
  const [settingsPage, setSettingsPage] = useState(null)
  const [draft, setDraft] = useState('')
  const [toast, setToast] = useState('')
  const [online, setOnline] = useState(false)
  const [nameInput, setNameInput] = useState('')
  const [nsecInput, setNsecInput] = useState('')
  const [authMode, setAuthMode] = useState('account')
  const [joinInput, setJoinInput] = useState('')
  const [chatName, setChatName] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [attachOpen, setAttachOpen] = useState(false)
  const [aiOpen, setAiOpen] = useState(false)
  const [aiMode, setAiMode] = useState(null)
  const [aiInput, setAiInput] = useState('')
  const [aiBusy, setAiBusy] = useState(false)
  const [busy, setBusy] = useState('')
  const [recording, setRecording] = useState(false)
  const [recSec, setRecSec] = useState(0)
  const [unameInput, setUnameInput] = useState('')
  const [loginInput, setLoginInput] = useState('')
  const [passInput, setPassInput] = useState('')
  const [accountMode, setAccountMode] = useState('login')
  const [newPass, setNewPass] = useState('')
  const [recCodeInput, setRecCodeInput] = useState('')
  const [resetCode, setResetCode] = useState('')
  const [resetSent, setResetSent] = useState(false)
  const [recoveryCode, setRecoveryCode] = useState('')
  const [emailInput, setEmailInput] = useState('')
  const [otpCode, setOtpCode] = useState('')
  const [otpHint, setOtpHint] = useState('')
  const [otpLogin, setOtpLogin] = useState('')
  const [tgUrl, setTgUrl] = useState('')
  const [highlightId, setHighlightId] = useState('')
  const [diag, setDiag] = useState(null)
  const [searchInput, setSearchInput] = useState('')
  const [searchResult, setSearchResult] = useState(null)
  const [searching, setSearching] = useState(false)
  const [viewer, setViewer] = useState('')
  const wallpaperFileRef = useRef(null)
  const [storyCompose, setStoryCompose] = useState(null)
  const [storyView, setStoryView] = useState(null)
  const [storyBusy, setStoryBusy] = useState(false)
  const [sysDark, setSysDark] = useState(() => { try { return window.matchMedia('(prefers-color-scheme: dark)').matches } catch { return true } })
  const storyFileRef = useRef(null)
  const storySeenSentRef = useRef(new Set())
  const [sheet, setSheet] = useState(null)
  const [trans, setTrans] = useState({})
  const [trs, setTrs] = useState({})
  const [fx, setFx] = useState(null)
  const [maint, setMaint] = useState('')
  function triggerFx(text) {
    const s = String(text || '')
    if (s.includes('🌽')) setFx({ t: 'corn', k: Date.now() })
    else if (s.includes('🎉')) setFx({ t: 'party', k: Date.now() })
    else if ((s.match(/❤️/g) || []).length >= 2) setFx({ t: 'love', k: Date.now() })
  }
  const [replyTo, setReplyTo] = useState(null)
  const [editing, setEditing] = useState(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [listQuery, setListQuery] = useState('')
  const [typing, setTyping] = useState({})
  const [atBottom, setAtBottom] = useState(true)
  const [forwarding, setForwarding] = useState(null)
  const [netOnline, setNetOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine)
  const [sheetChat, setSheetChat] = useState(null)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [stickerOpen, setStickerOpen] = useState(false)
  const [call, setCall] = useState(null)
  const [incoming, setIncoming] = useState(null)
  const [callSec, setCallSec] = useState(0)
  const [vnote, setVnote] = useState(null)
  const [vnoteSec, setVnoteSec] = useState(0)
  const [recMode, setRecMode] = useState('voice')
  const recModeRef = useRef('voice')
  const recHoldRef = useRef(null)
  const recWasHoldRef = useRef(false)
  const recSwallowRef = useRef(false)
  const recStartYRef = useRef(0)
  const recLockedRef = useRef(false)
  const recHoldActiveRef = useRef(false)
  const [recLocked, setRecLocked] = useState(false)
  const sfxRef = useRef(null)
  const [profileUser, setProfileUser] = useState(null)
  const [sessions, setSessions] = useState([])
  const [sessionsBusy, setSessionsBusy] = useState(false)
  const [notifGranted, setNotifGranted] = useState(() => { try { return !!('Notification' in window) && Notification.permission === 'granted' } catch { return false } })
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    let dead = false
    const check = () => { Perms.notifications().then((r) => { if (!dead) setNotifGranted(!!(r && r.granted)) }).catch(() => {}) }
    check()
    const onVis = () => { if (!document.hidden) check() }
    document.addEventListener('visibilitychange', onVis)
    return () => { dead = true; document.removeEventListener('visibilitychange', onVis) }
  }, [])

  // Schedule in the shade: off by default. When enabled, the notification is
  // refreshed on start, on returning to the app and every 10 minutes while open.
  const [schedNotif, setSchedNotif] = useState(() => schedNotifEnabled())
  const [schedTick, setSchedTick] = useState(0)
  useEffect(() => {
    try { localStorage.setItem(SCHED_NOTIF_KEY, schedNotif ? '1' : '0') } catch {}
    if (!Capacitor.isNativePlatform()) return
    if (!schedNotif) {
      try { Notif.schedule({ enabled: false }).catch(() => {}) } catch {}
      return
    }
    // Show the card at once from the native widget cache; the fetch below
    // replaces it with fresh data as soon as it arrives.
    try { Notif.schedule({ enabled: true }).catch(() => {}) } catch {}
    let dead = false
    let last = 0
    const apply = (data) => {
      if (!Array.isArray(data) || !data.length) return
      // Do not show "no lessons" from a cache that belongs to a previous week.
      const today = new Date().toDateString()
      if (!data.some((d) => d && new Date(d.date).toDateString() === today)) return
      const group = dbRef.current.scheduleGroup || SCHED_DEFAULT_GROUP
      const vk = lsGetJSON('sched.vk.v1')
      const n = buildScheduleNotif(group.name, data, vk && vk.changes)
      try { Notif.schedule({ enabled: true, ...n }).catch(() => {}) } catch {}
    }
    const load = async (force) => {
      if (dead) return
      if (!force && Date.now() - last < 20 * 60 * 1000) return
      last = Date.now()
      const group = dbRef.current.scheduleGroup || SCHED_DEFAULT_GROUP
      const key = 'sched.v1.' + group.id + '.current'
      const cached = lsGetJSON(key)
      if (cached && Array.isArray(cached.data)) apply(cached.data)
      try {
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), 12000)
        const r = await fetch(`${SCHED_API}/groups/${group.id}/schedules?week=current`, { signal: ctrl.signal })
        clearTimeout(timer)
        if (!r.ok) return
        const data = await r.json()
        if (!dead && Array.isArray(data) && data.length) { lsSetJSON(key, { at: Date.now(), data }); apply(data) }
      } catch {}
    }
    load(true)
    const onVis = () => { if (document.visibilityState === 'visible') load(false) }
    document.addEventListener('visibilitychange', onVis)
    const iv = setInterval(() => { if (document.visibilityState === 'visible') load(false) }, 10 * 60 * 1000)
    return () => { dead = true; clearInterval(iv); document.removeEventListener('visibilitychange', onVis) }
  }, [schedNotif, schedTick, db.scheduleGroup && db.scheduleGroup.id])
  async function toggleSchedNotif() {
    const next = !schedNotif
    // Ask for the notification permission first: enabling the card while the
    // system hides all notifications would look like a broken switch.
    if (next && Capacitor.isNativePlatform()) {
      try {
        let cur = await Perms.notifications()
        if (!cur || !cur.granted) cur = await Perms.requestNotifications()
        if (!cur || !cur.granted) {
          flash('Разреши уведомления в настройках Android')
          try { await Perms.openNotificationSettings() } catch {}
          return
        }
      } catch {}
    }
    setSchedNotif(next)
    if (next) setSchedTick((t) => t + 1)
  }
  const [chessId, setChessId] = useState(null)
  const [gameKind, setGameKind] = useState('chess')
  const [chessColor, setChessColor] = useState('w')
  const [evalById, setEvalById] = useState({})
  const [ratingEdits, setRatingEdits] = useState({})
  const [remoteStream, setRemoteStream] = useState(null)
  const [presence, setPresence] = useState({})
  const [editor, setEditor] = useState(null)
  const [vnZoom, setVnZoom] = useState(null)
  const [videoEdit, setVideoEdit] = useState(null)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [packName, setPackName] = useState('')
  const [stickerTab, setStickerTab] = useState('emoji')
  const [packLinkInput, setPackLinkInput] = useState('')
  const packInputRef = useRef(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [, setPresenceTick] = useState(0)
  const [netTick, setNetTick] = useState(0)
  const [pending, setPending] = useState([])

  const dbRef = useRef(db)
  dbRef.current = db
  const pendingOpenRef = useRef(null)
  const activeRef = useRef(activeId)
  activeRef.current = activeId
  const keyCache = useRef(new Map())
  const endRef = useRef(null)
  const lpRef = useRef(null)
  const typingSentRef = useRef(0)
  const readSentRef = useRef(0)
  const readTimerRef = useRef(null)
  const audioCtxRef = useRef(null)
  const suppressClickRef = useRef(false)
  const draftTimer = useRef(null)
  const pcRef = useRef(null)
  const localStreamRef = useRef(null)
  const remoteAudioRef = useRef(null)
  const callTimerRef = useRef(null)
  const callHandlerRef = useRef(null)
  const vnoteStreamRef = useRef(null)
  const vnoteRecRef = useRef(null)
  const vnoteTimerRef = useRef(null)
  const groupAvRef = useRef(null)
  const remoteStreamRef = useRef(null)
  const callRef = useRef(null)
  const incomingRef = useRef(null)
  const pendingAcceptRef = useRef('')
  const backRef = useRef(null)
  const callIdRef = useRef('')
  const endedCallsRef = useRef(new Map())
  const ringTimerRef = useRef(null)
  const dismissedCallsRef = useRef(new Set())
  const iceQueueRef = useRef([])
  const touchRef = useRef(null)
  const lastTapRef = useRef({ id: '', t: 0 })
  // Stable handle for the memoised message list; refreshed every render so DOM
  // handlers always call the current closures without invalidating the memo.
  const msgApiRef = useRef({})
  const [bursts, setBursts] = useState({})
  function burstHeart(id) {
    setBursts((b) => ({ ...b, [id]: (b[id] || 0) + 1 }))
    setTimeout(() => setBursts((b) => { const c = { ...b }; delete c[id]; return c }), 950)
  }
  const attemptsRef = useRef({})
  const olderRef = useRef(false)
  const anchorRef = useRef(null)
  const galGenRef = useRef(0)
  const galGridRef = useRef(null)
  const noAnimRef = useRef(new Set())
  const openedAtRef = useRef(0)
  const lastActiveRef = useRef(null)
  const handledCallsRef = useRef(new Set())
  const chessSeenRef = useRef(new Set())
  const accountKeyRef = useRef(null)
  const accountSaltRef = useRef('')
  const [acctReady, setAcctReady] = useState(0)
  const syncTimerRef = useRef(null)
  const avatarRef = useRef(null)
  const stickerRef = useRef(null)
  const inputRef = useRef(null)
  const messagesRef = useRef(null)
  const photoRef = useRef(null)
  const fileRef = useRef(null)
  const recRef = useRef(null)
  const stopRecReqRef = useRef(false)
  const recPointerIdRef = useRef(null)
  const recLockedAtRef = useRef(0)

  const pub = db.sk ? getPublicKey(hexToBytes(db.sk)) : null
  const active = db.chats.find((c) => c.id === activeId) || null
  const chatWall = (activeId && (db.chatStyles || {})[activeId]) || null
  const effectiveWallpaper = (chatWall && chatWall.wallpaperId) || db.wallpaperId || 'default'
  const customWallpaper = effectiveWallpaper === 'custom' ? db.wallpaperCustom : ''
  const profileCover = (PROFILE_COVERS.find(([id]) => id && id === db.profileBg) || [])[2] || ''
  const chatsKey = db.chats.map((c) => c.id).join('|')
  const mutedIds = (db.chats || []).filter((c) => c.muted).map((c) => c.id).join(',')
  callRef.current = call
  incomingRef.current = incoming

  // Android hardware back: navigate inside the app (like Telegram) instead of exiting.
  backRef.current = () => {
    if (modal) { setModal(null); return }
    if (sheet) { setSheet(null); return }
    if (sheetChat) { setSheetChat(null); return }
    if (vnZoom) { setVnZoom(null); return }
    if (chessId) { setChessId(null); return }
    if (view === 'chat') { setView('list'); setActiveId(null); return }
    if (tab !== 'chats') { setTab('chats'); return }
    try { CapApp.minimizeApp() } catch {}
  }

  // Persist with a short debounce: JSON.stringify of a large store on every
  // keystroke/presence tick caused visible jank. Flush on hide/exit.
  useEffect(() => {
    const t = setTimeout(() => save(db), 350)
    return () => clearTimeout(t)
  }, [db])
  useEffect(() => {
    const flush = () => { try { save(dbRef.current) } catch {} }
    const onHide = () => { if (document.visibilityState === 'hidden') flush() }
    window.addEventListener('pagehide', flush)
    window.addEventListener('beforeunload', flush)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('beforeunload', flush)
      document.removeEventListener('visibilitychange', onHide)
    }
  }, [])
  // Two tabs of the same account each keep their own copy of the chat state.
  // Without this they drift apart (one tab shows messages the other is missing)
  // and the last save wins in localStorage. Merge messages/chats by id so a
  // tab never loses what another tab already received. If the other tab
  // switched to a different account, reload instead of mixing accounts.
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key !== 'messenger.v1' || !e.newValue) return
      let next = null
      try { next = JSON.parse(e.newValue) } catch { return }
      const cur = dbRef.current
      if (!cur || !cur.sk || !next) return
      if (next.sk && next.sk !== cur.sk) { try { location.reload() } catch {} ; return }
      if (!next.sk || !next.login) return
      const nextMsgs = next.msgs || {}
      // Compute inside the updater so a message that arrived after the storage
      // event is not overwritten by the snapshot we just read.
      setDb((s) => {
        if (!s || !s.sk || s.sk !== cur.sk) return s
        const msgs = { ...(s.msgs || {}) }
        let changed = false
        for (const id in nextMsgs) {
          const a = msgs[id]
          const b = nextMsgs[id]
          if (!b) continue
          if (!a) { msgs[id] = b; changed = true; continue }
          const newer = (b.at || 0) > (a.at || 0) || (b.ed || 0) > (a.ed || 0) || (b.ty || 0) > (a.ty || 0) || (b.del && !a.del)
          if (newer) { msgs[id] = { ...a, ...b }; changed = true }
        }
        const have = new Set((s.chats || []).map((c) => c.id))
        const chats = [...(s.chats || [])]
        for (const c of next.chats || []) {
          if (!c || !c.id || have.has(c.id)) continue
          chats.push(c)
          have.add(c.id)
          changed = true
        }
        if (!changed) return s
        return { ...s, msgs, chats }
      })
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  useEffect(() => {
    if (!pub || !db.avatar) return
    if ((db.avatars || {})[pub]) return
    setDb((s) => ({ ...s, avatars: { ...(s.avatars || {}), [pub]: db.avatar } }))
  }, [pub, db.avatar])

  useEffect(() => {
    if (!db.sk || !db.login || accountKeyRef.current) return
    let dead = false
    restoreAccountKey().then((k) => { if (!dead && k) { accountKeyRef.current = k; setAcctReady((x) => x + 1) } })
    return () => { dead = true }
  }, [db.sk, db.login])

  useEffect(() => {
    if (!db.sk || !db.login) return
    clearTimeout(syncTimerRef.current)
    syncTimerRef.current = setTimeout(async () => {
      try {
        const data = { sk: db.sk, name: db.name, username: db.username, avatar: db.avatar, chats: db.chats, recovery: db.recovery || '', stories: db.stories || [], storySeen: db.storySeen || {} }
        const syncKey = await deriveSyncKey(db.sk)
        const sblob = await seal(syncKey, data)
        const body = { login: db.login, sblob, username: db.username || '', recovery: db.recovery || '' }
        if (accountKeyRef.current) {
          const k = await accountKeyB64(accountKeyRef.current)
          if (k) body.k = k
        }
        if (db.recovery) {
          try { body.rblob = await seal(await deriveRecoveryKey(db.recovery, db.login), data) } catch {}
        }
        if (accountKeyRef.current && accountSaltRef.current) {
          try { body.blob = await seal(accountKeyRef.current, data); body.salt = accountSaltRef.current } catch {}
        }
        const target = WORKER + '/auth/put'
        await fetch(target, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: nip98Header(target, 'POST', db.sk) },
          body: JSON.stringify(body)
        })
      } catch {}
    }, 1500)
    return () => clearTimeout(syncTimerRef.current)
  }, [db.sk, db.login, db.name, db.username, db.avatar, db.recovery, chatsKey, db.stories, db.storySeen, acctReady])

  // A minute tick keeps the "Авто" theme in sync with the clock without polling.
  const [clockMin, setClockMin] = useState(() => Math.floor(Date.now() / 60000))
  useEffect(() => {
    const t = setInterval(() => setClockMin(Math.floor(Date.now() / 60000)), 30000)
    return () => clearInterval(t)
  }, [])
  const minutesOfDay = (s) => {
    const m = String(s || '').match(/^(\d{2}):(\d{2})$/)
    return m ? Number(m[1]) * 60 + Number(m[2]) : 0
  }
  const autoSun = db.autoMode === 'sunset'
    ? sunTimes(new Date(clockMin * 60000), (db.geo || { lat: 55.15 }).lat, (db.geo || { lon: 65.53 }).lon)
    : null
  const autoLight = (() => {
    const now = new Date(clockMin * 60000)
    const cur = now.getHours() * 60 + now.getMinutes()
    const start = autoSun ? autoSun.sunrise : minutesOfDay(db.autoStart || '07:00')
    const end = autoSun ? autoSun.sunset : minutesOfDay(db.autoEnd || '23:00')
    return start <= end ? (cur >= start && cur < end) : (cur >= start || cur < end)
  })()

  const chatThemeId = (activeId && ((db.chatStyles || {})[activeId] || {}).theme) || ''
  const themeId = chatThemeId || db.theme
  const userTheme = themeId && themeId.startsWith('user:')
    ? (db.customThemes || []).find((t) => 'user:' + t.id === themeId)
    : null
  const tokenTheme = userTheme || (THEME_BY_ID[themeId] && THEME_BY_ID[themeId].kind === 'tok' ? THEME_BY_ID[themeId] : null)
  const palette = tokenTheme ? themePalette(tokenTheme) : null
  const cssTheme = THEME_BY_ID[themeId] && THEME_BY_ID[themeId].kind !== 'tok' && THEME_BY_ID[themeId].kind !== 'auto'
  const resolvedTheme = cssTheme
    ? themeId
    : themeId === 'auto'
      ? (autoLight ? 'light' : 'dark')
      : themeId === 'system'
        ? (sysDark ? 'dark' : 'light')
        : 'dark'

  useEffect(() => {
    try {
      const mq = window.matchMedia('(prefers-color-scheme: dark)')
      const on = (e) => setSysDark(e.matches)
      if (mq.addEventListener) mq.addEventListener('change', on)
      else mq.addListener(on)
      return () => { if (mq.removeEventListener) mq.removeEventListener('change', on); else mq.removeListener(on) }
    } catch {}
  }, [])

  useLayoutEffect(() => {
    const root = document.documentElement
    const customAccent = /^#[0-9a-f]{6}$/i.test(db.accent || '')
    const a = customAccent
      ? { a: db.accent, b: lightenHex(db.accent, 0.22) }
      : (ACCENTS.find((x) => x.id === (db.accent || 'blue')) || ACCENTS[0])
    root.dataset.theme = tokenTheme ? 'tok' : resolvedTheme
    if (palette) root.dataset.mode = palette.light ? 'light' : 'dark'
    else delete root.dataset.mode
    root.dataset.font = db.fontScale || 'normal'
    root.dataset.bubbles = db.bubbleStyle || 'classic'
    root.dataset.fontfamily = db.fontFamily || 'system'
    root.dataset.msgweight = db.msgWeight || 'normal'
    root.dataset.glow = db.glow === false ? 'off' : 'on'
    root.dataset.avataranim = db.avatarAnim ? 'on' : 'off'
    // Generated/custom themes paint every surface from their own palette;
    // switching back to a CSS theme must remove those inline values again.
    THEME_VARS.forEach((v) => root.style.removeProperty(v))
    if (palette) Object.entries(palette.vars).forEach(([k, v]) => root.style.setProperty(k, v))
    root.style.setProperty('--accent', a.a)
    root.style.setProperty('--accent2', a.b)
    root.style.setProperty('--bubble-out-a', a.a)
    root.style.setProperty('--bubble-out-b', a.b)
    root.style.setProperty('--msg-radius', (db.msgRadius || 16) + 'px')
    root.style.setProperty('--msg-width', (db.msgWidth || 76) + '%')
    root.style.setProperty('--msg-gap', (db.msgGap ?? 3) + 'px')
    root.style.setProperty('--msg-weight', db.msgWeight === 'bold' ? '600' : db.msgWeight === 'medium' ? '500' : '400')
    // Derive translucent accent shades so selection/unread/focus states follow
    // whichever accent the person picked instead of staying default blue.
    const rgb = (hex) => {
      const h = String(hex).replace('#', '')
      const n = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
      return [parseInt(n.slice(0, 2), 16), parseInt(n.slice(2, 4), 16), parseInt(n.slice(4, 6), 16)]
    }
    const [r, g, b] = rgb(a.a)
    root.style.setProperty('--accent-soft', `rgba(${r}, ${g}, ${b}, .14)`)
    root.style.setProperty('--accent-soft-strong', `rgba(${r}, ${g}, ${b}, .28)`)
    root.style.setProperty('--accent-ring', `rgba(${r}, ${g}, ${b}, .18)`)
    root.style.setProperty('--accent-shadow', `rgba(${r}, ${g}, ${b}, .34)`)
    try {
      let meta = document.querySelector('meta[name="theme-color"]')
      if (!meta) { meta = document.createElement('meta'); meta.name = 'theme-color'; document.head.appendChild(meta) }
      const tc = palette ? palette.bg : ({
        light: '#f7f9fc', amoled: '#000000', tinted: '#08131f', sunset: '#1a0e18',
        ocean: '#06141a', forest: '#08150f', neon: '#0a0715'
      }[resolvedTheme] || '#0e1621')
      meta.content = tc
    } catch {}
  }, [tokenTheme, palette, resolvedTheme, chatThemeId, db.accent, db.fontScale, db.bubbleStyle, db.fontFamily, db.msgWeight, db.glow, db.msgWidth, db.msgRadius, db.msgGap, db.avatarAnim])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 2500); return () => clearTimeout(t) }, [toast])

  // ---- smart alarm: schedule cache, next wake-up and native sync ----------
  useEffect(() => {
    const group = db.scheduleGroup
    if (!group || group.id == null) return
    let dead = false
    const cached = loadSchedCache()
    if (cached && cached.group && cached.group.id === group.id && Array.isArray(cached.days)) setSchedFull(cached)
    const run = async () => {
      try {
        const days = await fetchSchedule(group, 9000)
        if (dead) return
        saveSchedCache(group, days)
        setSchedFull({ at: Date.now(), group: { id: group.id, name: group.name }, days, err: '' })
      } catch {
        if (dead) return
        const c = loadSchedCache()
        if (c && Array.isArray(c.days) && c.days.length) setSchedFull({ ...c, err: 'offline' })
        else setSchedFull({ at: 0, group: { id: group.id, name: group.name }, days: [], err: 'fail' })
      }
    }
    run()
    const iv = setInterval(run, 30 * 60 * 1000)
    const onVis = () => { if (!document.hidden) run() }
    document.addEventListener('visibilitychange', onVis)
    return () => { dead = true; clearInterval(iv); document.removeEventListener('visibilitychange', onVis) }
  }, [db.scheduleGroup && db.scheduleGroup.id])

  const alarmDays = (schedFull && Array.isArray(schedFull.days)) ? schedFull.days : []
  const alarmPlan = useMemo(
    () => buildPlan(db.alarm, alarmDays, clockMin * 60000),
    [db.alarm, schedFull, clockMin]
  )
  alarmDaysRef.current = alarmDays

  useEffect(() => {
    if (!Alarm) return
    const config = {
      ...db.alarm,
      groupId: db.scheduleGroup && db.scheduleGroup.id != null ? db.scheduleGroup.id : db.alarm.groupId,
      groupName: (db.scheduleGroup && db.scheduleGroup.name) || db.alarm.groupName
    }
    const payload = { config, rings: alarmPlan.rings.filter((r) => !stoppedChainRef.current.has(r.baseId || r.id) && !dismissedRingRef.current.has(r.id)) }
    const sig = JSON.stringify(payload)
    if (sig === alarmSyncRef.current) return
    alarmSyncRef.current = sig
    Alarm.sync(payload).catch(() => {})
  }, [alarmPlan.rings, db.alarm, db.scheduleGroup])

  const alarmNext = alarmPlan.next
  const alarmSmartNext = alarmPlan.rings.find((r) => r.smart && !r.chainIndex && r.at >= clockMin * 60000) || null
  const alarmSyncState = (() => {
    if (!db.scheduleGroup) return { kind: 'warn', text: 'Нет расписания' }
    if (!schedFull || schedFull.err === 'fail') return { kind: 'err', text: 'Не получено' }
    if (schedFull.err === 'offline') return { kind: 'warn', text: 'Офлайн · кеш' }
    return { kind: 'ok', text: 'Синхронизировано' }
  })()
  const alarmPermWarn = (() => {
    if (!Alarm || !alarmPerm) return ''
    const miss = []
    if (alarmPerm.exact === false) miss.push('точные будильники')
    if (alarmPerm.notifications === false) miss.push('уведомления')
    if (alarmPerm.fullScreen === false) miss.push('экран на блокировке')
    return miss.length ? 'Не включено: ' + miss.join(', ') : ''
  })()
  const fixAlarmPerms = async () => {
    if (!Alarm) { flash('Разрешения нужны только в приложении на Android'); return }
    try { if (alarmPerm && alarmPerm.notifications === false && Perms.requestNotifications) await Perms.requestNotifications() } catch {}
    try { await Alarm.prepare() } catch {}
    try { const r = await Alarm.status(); setAlarmPerm(r) } catch {}
    flash('Разрешения проверены')
  }
  // Tell the person when a schedule change moved the wake-up. The previous
  // value is stored locally, so a background refresh that shifts the first
  // lesson produces exactly one notice, not a stream of them.
  useEffect(() => {
    const at = alarmSmartNext ? alarmSmartNext.at : 0
    if (!at || !db.alarm.enabled) return
    const key = 'ms.alarmNext'
    let prev = null
    try { prev = JSON.parse(localStorage.getItem(key) || 'null') } catch {}
    if (prev && prev.at && Math.abs(prev.at - at) >= 60000 && at - Date.now() > 3600000) {
      const msg = 'Новое время пробуждения — ' + fmtClock(at) + (alarmSmartNext.lessonTime ? ', первая пара в ' + alarmSmartNext.lessonTime : '')
      flash('Будильник перенесён на ' + fmtClock(at))
      try { if (Alarm && Alarm.notice) Alarm.notice({ title: 'Будильник перенесён', text: msg }).catch(() => {}) } catch {}
    }
    try { localStorage.setItem(key, JSON.stringify({ at, lesson: alarmSmartNext.lessonTime || '', date: alarmSmartNext.date || '' })) } catch {}
  }, [alarmSmartNext ? alarmSmartNext.at : 0, db.alarm.enabled])

  const alarmBaseId = alarmRing ? (alarmRing.baseId || alarmRing.id) : ''
  const stopAlarm = (mode) => {
    if (alarmBaseId) stoppedChainRef.current.add(alarmBaseId)
    if (alarmRing && alarmRing.id) dismissedRingRef.current.add(alarmRing.id)
    try { if (Alarm && alarmRing) Alarm.stop({ id: alarmBaseId }) } catch {}
    setAlarmRing(null)
    alarmSyncRef.current = ''
    flash(mode === 'snooze' ? 'Отложено' : mode === 'emergency' ? 'Будильник выключен' : 'Доброе утро!')
  }
  const snoozeAlarm = (min) => {
    if (alarmRing && alarmRing.id) dismissedRingRef.current.add(alarmRing.id)
    try { if (Alarm && alarmRing) Alarm.snooze({ ring: alarmRing, minutes: min }) } catch {}
    setAlarmRing(null)
    alarmSyncRef.current = ''
    flash('Отложено на ' + min + ' мин')
  }
  const testAlarm = () => {
    const a = db.alarm
    const now = Date.now()
    const ring = {
      id: 'test-' + now, baseId: 'test-' + now, test: true, smart: true, at: now,
      title: a.title, text: a.text, melody: a.melody, sound: a.melody === 'custom' ? (a.customSound || '') : '',
      volume: a.volume, ramp: a.ramp, vibrate: a.vibrate, vibe: a.vibe,
      duration: a.duration, snooze: a.snooze, voice: a.voice, weather: a.weather,
      brightness: a.brightness, emergency: a.emergency, tasks: a.tasks,
      group: (db.scheduleGroup && db.scheduleGroup.name) || a.groupName,
      lessonTime: alarmNext ? alarmNext.lessonTime : '',
      lessonTitle: alarmNext ? alarmNext.lessonTitle : '',
      dateLabel: new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })
    }
    setAlarmRing(ring)
    try { if (Alarm) Alarm.test({ ring }) } catch {}
  }
  const saveAlarmSound = async (file) => {
    if (!file) return
    setAlarmSoundBusy(true)
    try {
      const buf = await file.arrayBuffer()
      let bytes = new Uint8Array(buf)
      if (bytes.length > 6 * 1024 * 1024) { flash('Файл больше 6 МБ'); return }
      let bin = ''
      const step = 0x8000
      for (let i = 0; i < bytes.length; i += step) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step))
      const b64 = btoa(bin)
      if (!Alarm) { flash('Своя запись работает в приложении на Android'); return }
      const res = await Alarm.saveSound({ name: String(file.name || 'sound').slice(0, 40), data: b64 })
      if (res && res.path) {
        setDb((s) => ({ ...s, alarm: { ...s.alarm, melody: 'custom', customSound: res.path, customSoundName: String(file.name || 'Своя запись').slice(0, 40) } }))
        flash('Своя мелодия сохранена')
      }
    } catch { flash('Не получилось сохранить запись') }
    finally { setAlarmSoundBusy(false) }
  }

  const patchAlarm = (p) => setDb((s) => ({ ...s, alarm: normalizeAlarm({ ...s.alarm, ...p }) }))
  const patchLead = (wd, v) => setDb((s) => {
    const lead = [...(s.alarm.lead || [])]
    lead[wd] = v
    return { ...s, alarm: normalizeAlarm({ ...s.alarm, lead }) }
  })
  const toggleAlarmDay = (wd) => setDb((s) => {
    const days = s.alarm.days || []
    const next = days.includes(wd) ? days.filter((d) => d !== wd) : [...days, wd]
    return { ...s, alarm: normalizeAlarm({ ...s.alarm, days: next }) }
  })
  const patchTasks = (p) => setDb((s) => ({ ...s, alarm: normalizeAlarm({ ...s.alarm, tasks: { ...s.alarm.tasks, ...p } }) }))
  const newCustomDraft = () => ({
    id: 'c' + Date.now().toString(36),
    enabled: true,
    time: '07:00',
    days: [1, 2, 3, 4, 5],
    title: 'Будильник',
    text: '',
    voice: '',
    melody: 'classic',
    volume: 70,
    duration: 45,
    snooze: 5,
    repeats: 0,
    gap: 5,
    tasks: { ...DEFAULT_TASKS }
  })
  const saveCustomDraft = () => {
    const d = alarmDraft
    if (!d) return
    setDb((s) => {
      const list = s.alarm.customs || []
      const exists = list.some((c) => c.id === d.id)
      const next = exists ? list.map((c) => (c.id === d.id ? d : c)) : [...list, d]
      return { ...s, alarm: normalizeAlarm({ ...s.alarm, customs: next }) }
    })
    setAlarmDraft(null)
    alarmSyncRef.current = ''
    flash('Будильник сохранён')
  }
  const removeCustom = (id) => {
    setDb((s) => ({ ...s, alarm: normalizeAlarm({ ...s.alarm, customs: (s.alarm.customs || []).filter((c) => c.id !== id) }) }))
    alarmSyncRef.current = ''
    flash('Будильник удалён')
  }
  const copyCustom = (c) => {
    setDb((s) => ({ ...s, alarm: normalizeAlarm({ ...s.alarm, customs: [...(s.alarm.customs || []), { ...c, id: 'c' + Date.now().toString(36), title: String(c.title).slice(0, 32) + ' (копия)' }] }) }))
    alarmSyncRef.current = ''
    flash('Скопировано')
  }
  const patchCustom = (id, p) => setDb((s) => ({ ...s, alarm: normalizeAlarm({ ...s.alarm, customs: (s.alarm.customs || []).map((c) => (c.id === id ? { ...c, ...p } : c)) }) }))

  // Native side reports when an alarm actually fires (screen locked or app in
  // background). MainActivity forwards it as a window event; if the page was
  // not mounted yet, the ring waits in Alarm.pending().
  useEffect(() => {
    const suppressed = (ring) => !!ring && (
      stoppedChainRef.current.has(ring.baseId || ring.id) ||
      dismissedRingRef.current.has(ring.id)
    )
    const onAlarm = (e) => {
      try {
        const raw = e && e.detail
        const ring = typeof raw === 'string' ? JSON.parse(raw) : raw
        if (ring && !suppressed(ring)) setAlarmRing(ring)
      } catch {}
    }
    window.addEventListener('msAlarm', onAlarm)
    if (Alarm) {
      Alarm.pending().then((r) => {
        if (r && r.ring) {
          try {
            const ring = JSON.parse(r.ring)
            if (!suppressed(ring)) setAlarmRing(ring)
          } catch {}
        }
      }).catch(() => {})
    }
    return () => window.removeEventListener('msAlarm', onAlarm)
  }, [])

  // Whether Android will actually wake the phone: exact alarms, notification
  // permission and full-screen intent are three separate switches.
  useEffect(() => {
    if (!Alarm) return
    let dead = false
    const load = () => {
      Alarm.status().then((r) => { if (!dead && r) setAlarmPerm(r) }).catch(() => {})
    }
    load()
    const onVis = () => { if (!document.hidden) load() }
    document.addEventListener('visibilitychange', onVis)
    return () => { dead = true; document.removeEventListener('visibilitychange', onVis) }
  }, [])

  // Web/PWA fallback: if the app is open when the planned ring time arrives,
  // show the wake-up screen ourselves. Native does not need this.
  useEffect(() => {
    if (alarmRing) return
    const now = clockMin * 60000
    const due = alarmPlan.rings.find((r) =>
      r.at <= now && now - r.at < 4 * 60000 && !r.chainIndex &&
      !stoppedChainRef.current.has(r.baseId || r.id) &&
      !dismissedRingRef.current.has(r.id))
    if (due) setAlarmRing(due)
  }, [clockMin, alarmPlan, alarmRing])

  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 120) + 'px'
  }, [draft])
  useEffect(() => {
    setAtBottom(true)
    const t = setTimeout(() => { const el = messagesRef.current; if (el) el.scrollTop = el.scrollHeight }, 90)
    return () => clearTimeout(t)
  }, [activeId])

  // Check for a new build and offer an in-app update.
  const [phoneBusy, setPhoneBusy] = useState(false)
  const [backups, setBackups] = useState(null)
  const toB64 = (u8) => { let s = ''; const CH = 0x8000; for (let i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH)); return btoa(s) }
  const fromB64 = (s) => { const bin = atob(s); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); return u8 }
  async function phoneJob(op, key, data, tries, extra) {
    try {
      const t1 = WORKER + '/phone/job'
      const r = await fetch(t1, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: nip98Header(t1, 'POST', dbRef.current.sk) }, body: JSON.stringify(Object.assign({ op, key, data }, extra || {})) })
      const d = await r.json()
      if (!d || !d.id) return { error: (d && d.error) || 'no id' }
      const t2 = WORKER + '/phone/res'
      const n = tries || 60
      for (let i = 0; i < n; i++) {
        await new Promise((res) => setTimeout(res, 700))
        const rr = await fetch(t2, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: nip98Header(t2, 'POST', dbRef.current.sk) }, body: JSON.stringify({ id: d.id }) })
        const rd = await rr.json()
        if (rd && rd.res) {
          try { localStorage.setItem('ms.phoneSeen', String(Date.now())) } catch {}
          return rd.res
        }
      }
      return { error: 'timeout' }
    } catch { return { error: 'net' } }
  }
  function phoneFailText(res) {
    const e = String((res && res.error) || '')
    if (/limit/i.test(e)) return 'Дневной лимит Cloudflare исчерпан — заработает после 03:00 МСК'
    if (/queue busy/i.test(e)) return 'Очередь занята, попробуйте ещё раз'
    return 'Телефон не отвечает (агент запущен?)'
  }
  useEffect(() => {
    setPhoneStorage({
      put: (name, blob) => blob.arrayBuffer().then((buf) => phoneJob('put', name, toB64(new Uint8Array(buf)), 40)),
      mirror: (items) => phoneJob('mirror', undefined, undefined, 420, { items }),
      get: async (name) => {
        const r = await phoneJob('get', name, undefined, 5)
        if (!r || r.error || !r.data) return null
        return new Blob([fromB64(r.data)])
      },
      enabled: () => dbRef.current.phoneMedia !== false && Date.now() - Number(localStorage.getItem('ms.phoneSeen') || 0) < 10 * 60 * 1000
    })
  }, [])
  async function autoBackup() {
    try {
      const enc = await encryptBackup({ v: 1, at: Date.now(), db: dbRef.current })
      const res = await phoneJob('put', 'backup-' + Date.now() + '.bin', toB64(enc))
      if (res && res.ok) {
        try { localStorage.setItem('ms.phoneBackupAt', String(Date.now())) } catch {}
        pruneBackups()
      }
    } catch {}
  }
  async function pruneBackups() {
    try {
      const res = await phoneJob('list', undefined, undefined, 30)
      if (!res || !res.items) return
      const old = res.items.filter((x) => x.key && x.key.indexOf('backup-') === 0).sort((a, b) => (b.at || 0) - (a.at || 0)).slice(10)
      for (const x of old) await phoneJob('del', x.key, undefined, 10)
    } catch {}
  }
  useEffect(() => {
    if (!db.phoneAuto || !pub || !db.sk) return
    const last = Number(localStorage.getItem('ms.phoneBackupAt') || 0)
    if (Date.now() - last < 24 * 3600 * 1000) return
    const t = setTimeout(() => { autoBackup() }, 20000)
    return () => clearTimeout(t)
  }, [db.phoneAuto, pub, db.sk])
  async function backupKey() {
    const enc = new TextEncoder()
    const material = await crypto.subtle.importKey('raw', enc.encode('corn:' + (dbRef.current.sk || '')), 'PBKDF2', false, ['deriveKey'])
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: enc.encode('corn-backup-v1'), iterations: 120000, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  }
  async function encryptBackup(obj) {
    const key = await backupKey()
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj)))
    const out = new Uint8Array(iv.length + ct.byteLength)
    out.set(iv, 0); out.set(new Uint8Array(ct), iv.length)
    return out
  }
  async function decryptBackup(buf) {
    const key = await backupKey()
    const iv = buf.slice(0, 12), ct = buf.slice(12)
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct)
    return JSON.parse(new TextDecoder().decode(pt))
  }
  async function checkPhone() {
    setPhoneBusy(true)
    flash('Проверяю телефон…')
    const res = await phoneJob('health', undefined, undefined, 20)
    if (res && res.ok) {
      try { localStorage.setItem('ms.phoneSeen', String(Date.now())) } catch {}
      const free = res.free > 0 ? ' · ' + (res.free / 1073741824).toFixed(1) + ' ГБ свободно' : ''
      flash('Телефон на связи ✓' + free + (Number(res.version || 0) < 4 ? ' · обновите агента' : ''))
    } else flash(phoneFailText(res))
    setPhoneBusy(false)
  }
  async function makeBackup() {
    setPhoneBusy(true)
    try {
      const enc = await encryptBackup({ v: 1, at: Date.now(), db: dbRef.current })
      const key = 'backup-' + Date.now() + '.bin'
      const res = await phoneJob('put', key, toB64(enc))
      if (!res || res.error) throw new Error(res && res.error)
      flash('Бэкап переписок создан ✓')
      pruneBackups()
    } catch { flash('Не удалось создать бэкап (телефон офлайн?)') }
    setPhoneBusy(false)
  }
  async function openBackups() {
    setBackups(null)
    const res = await phoneJob('list')
    setBackups(res && res.items ? res.items.filter((x) => x.key && x.key.indexOf('backup-') === 0).sort((a, b) => (b.at || 0) - (a.at || 0)) : [])
  }
  async function restoreBackup(key) {
    setPhoneBusy(true)
    try {
      const res = await phoneJob('get', key)
      if (!res || res.error || !res.data) throw new Error('bad')
      const obj = await decryptBackup(fromB64(res.data))
      if (!obj || !obj.db) throw new Error('bad')
      setDb(normalize(obj.db))
      flash('Восстановлено из бэкапа ✓')
    } catch { flash('Не удалось восстановить') }
    setPhoneBusy(false)
  }
  async function phoneStats() {
    setPhoneBusy(true)
    const res = await phoneJob('list', undefined, undefined, 20)
    if (res && res.items) {
      const bytes = res.items.reduce((s, x) => s + (x.size || 0), 0)
      const backups = res.items.filter((x) => x.key && x.key.indexOf('backup-') === 0).length
      const media = res.items.length - backups
      flash(`На телефоне: ${media} медиа, ${backups} бэкапов · ${(bytes / 1048576).toFixed(1)} МБ`)
    } else flash(phoneFailText(res))
    setPhoneBusy(false)
  }
  async function copyMediaToPhone() {
    let mirror = []
    try { mirror = JSON.parse(localStorage.getItem('ms.phoneMirror') || '[]') } catch {}
    setPhoneBusy(true)
    flash('Проверяю телефон…')
    const h = await phoneJob('health', undefined, undefined, 10)
    if (!h || !h.ok) { setPhoneBusy(false); flash(phoneFailText(h)); return }
    // Compare against what is really on the phone, not the local mirror index:
    // the index can be stale after an agent was replaced.
    const lr = await phoneJob('list', undefined, undefined, 30)
    const have = new Set(((lr && lr.items) || []).map((x) => x && x.key).filter(Boolean))
    const seen = new Set()
    const rows = []
    for (const m of Object.values(dbRef.current.msgs || {})) {
      for (const a of (m.a || [])) {
        if (!a || !a.path || !a.k) continue
        if (!['photo', 'video', 'voice', 'file'].includes(a.kind)) continue
        if ((a.size || 0) > 12 * 1024 * 1024) continue
        if (seen.has(a.path)) continue
        seen.add(a.path)
        const name = String(a.path).split('/').pop()
        if (have.has(name)) continue
        rows.push({ path: a.path, name, at: m.at || m.ts || 0 })
      }
    }
    rows.sort((x, y) => y.at - x.at)
    const list = rows.slice(0, 96)
    if (!list.length) {
      try { localStorage.setItem('ms.phoneMirror', JSON.stringify([...new Set([...mirror, ...have])].slice(-500))) } catch {}
      setPhoneBusy(false)
      flash('Все медиа уже на телефоне ✓')
      return
    }
    let ok = 0, skip = 0
    for (let i = 0; i < list.length; i += 8) {
      const chunk = list.slice(i, i + 8)
      flash(`Копирую на телефон ${Math.min(list.length, i + chunk.length)}/${list.length}…`)
      const r = await mirrorToPhone(chunk.map((x) => ({ path: x.path, name: x.name })))
      ok += r.saved.length
      skip += r.failed.length
      if (!r.saved.length && r.failed.length) { flash('Телефон не отвечает — продолжи позже'); break }
    }
    setPhoneBusy(false)
    flash(`Скопировано на телефон: ${ok}${skip ? ' · не удалось: ' + skip : ''}`)
  }

  function openExternal(u) {
    try {
      if (Capacitor.isNativePlatform()) {
        Perms.openUrl({ url: u }).catch(() => { try { window.open(u, '_blank') } catch {} })
        return
      }
    } catch {}
    try { window.open(u, '_blank') } catch {}
  }

  // Explicit connection check that works inside the Android WebView too.
  // (window.open('/diag') was silently blocked there, so the button did nothing.)
  async function checkServerLink() {
    flash('Проверяю сервер…')
    try {
      const c = new AbortController()
      const t = setTimeout(() => c.abort(), 10000)
      const r = await fetch(WORKER + '/status', { cache: 'no-store', signal: c.signal })
      clearTimeout(t)
      if (!r.ok) throw new Error(String(r.status))
      const d = await r.json().catch(() => ({}))
      flash('Сервер на связи ✓' + (d && d.maint ? ' · идут работы' : ''))
    } catch { flash('Сервер не отвечает. Проверь интернет.') }
  }

  // The update is downloaded and the installer opened automatically, once per
  // published build. A sha is remembered so it cannot loop on every launch.
  function maybeAutoUpdate(info) {
    try {
      if (!Capacitor.isNativePlatform()) return
      const sha = String((info && (info.sha || info.version)) || '')
      if (!sha || localStorage.getItem('ms.autoUpdateSha') === sha) return
      localStorage.setItem('ms.autoUpdateSha', sha)
      setTimeout(() => { updateApp() }, 5000)
    } catch {}
  }

  // A dismissed banner must stay dismissed for that exact release, otherwise
  // every launch keeps offering the build the user already skipped.
  function updateTag(info) {
    return String((info && info.sha) || '') + '|' + String((info && info.version) || '')
  }
  function updateSkipped(info) {
    try { return localStorage.getItem('ms.updateSkipped') === updateTag(info) } catch { return false }
  }
  function showUpdate(info, force) {
    if (!force && updateSkipped(info)) { setUpdateInfo(null); return }
    setUpdateInfo(info)
    maybeAutoUpdate(info)
    if (force) flash('Доступно обновление — нажми «Скачать»')
  }
  function dismissUpdate() {
    try { if (updateInfo) localStorage.setItem('ms.updateSkipped', updateTag(updateInfo)) } catch {}
    setUpdateInfo(null)
    flash('Баннер скрыт. Обновление осталось в настройках')
  }

  async function checkUpdate(force) {
    try {
      const res = await fetch(WORKER + '/latest', { cache: 'no-store' })
      if (!res.ok) { if (force) flash('Не удалось проверить обновление'); return }
      const d = await res.json()
      const mySha = typeof __BUILD_SHA__ !== 'undefined' ? __BUILD_SHA__ : ''
      const v = String((d && d.version) || '')
      const sha = String((d && d.sha) || '')
      if (mySha && /^[0-9a-f]{7,40}$/.test(sha)) {
        if (sha.slice(0, 12) !== mySha.slice(0, 12)) showUpdate(d, force)
        else { setUpdateInfo(null); if (force) flash('Установлена последняя версия') }
        return
      }
      const vt = Date.parse(v)
      const bt = Date.parse(typeof __BUILD_TIME__ !== 'undefined' ? __BUILD_TIME__ : '') || 0
      if (vt && bt && vt > bt + 60000) showUpdate(d, force)
      else { setUpdateInfo(null); if (force) flash('Установлена последняя версия') }
    } catch { if (force) flash('Не удалось проверить обновление') }
  }
  useEffect(() => {
    checkUpdate(false)
    const t = setInterval(() => checkUpdate(false), 30 * 60 * 1000)
    const onVis = () => { if (document.visibilityState === 'visible') checkUpdate(false) }
    document.addEventListener('visibilitychange', onVis)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis) }
  }, [])
  useEffect(() => {
    if (!atBottom) return
    const el = messagesRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [msgsCount, atBottom])

  // When the on-screen keyboard opens/closes, keep the chat pinned to the bottom.
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const onResize = () => {
      setAtBottom(true)
      setTimeout(() => { const el = messagesRef.current; if (el) el.scrollTop = el.scrollHeight }, 60)
    }
    vv.addEventListener('resize', onResize)
    return () => vv.removeEventListener('resize', onResize)
  }, [])

  // While older history is streaming in above, keep the viewport pinned to the same
  // content (no jump) instead of letting the growing list push it around.
  useLayoutEffect(() => {
    const el = messagesRef.current
    const a = anchorRef.current
    if (!el || !a) return
    const d = el.scrollHeight - a.h
    if (d > 0) el.scrollTop += d
    a.h = el.scrollHeight
  }, [msgsCount])

  // invite link on open
  useEffect(() => {
    const sm = location.hash.match(/^#s=([A-Za-z0-9_-]+)$/)
    if (sm) {
      history.replaceState(null, '', location.pathname + location.search)
      return
    }
    const m = location.hash.match(/^#j=([a-zA-Z0-9_-]+)\.([A-Za-z0-9_-]+)(?:\.(.+))?$/)
    if (!m) {
      const pm = location.hash.match(/^#pack=([0-9a-f]{64})\.([a-zA-Z0-9_-]+)$/)
      if (pm) {
        history.replaceState(null, '', location.pathname + location.search)
        setTimeout(() => addPackByLink(pm[1] + '.' + pm[2]), 900)
      }
      return
    }
    let nm = ''
    if (m[3]) { try { nm = decodeURIComponent(m[3]) } catch { nm = m[3] } }
    const chat = { id: m[1], key: m[2], name: nm || 'Чат', type: 'group', ts: Date.now() }
    setDb((s) => (s.chats.some((c) => c.id === chat.id) ? s : { ...s, chats: [chat, ...s.chats] }))
    setActiveId(chat.id)
    setView('chat')
    history.replaceState(null, '', location.pathname + location.search)
  }, [])

  useEffect(() => {
    const q = new URLSearchParams(location.search)
    const op = q.get('open')
    if (op) { openChat(op); history.replaceState(null, '', location.pathname) }
  }, [])

  useEffect(() => {
    const bump = () => setNetTick((t) => t + 1)
    const iv = setInterval(bump, 60000)
    const onVis = () => { if (document.visibilityState === 'visible') bump() }
    window.addEventListener('online', bump)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      clearInterval(iv)
      window.removeEventListener('online', bump)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [])

  // subscriptions
  useEffect(() => {
    if (!pub || !db.chats.length) { setOnline(false); return }
    let dead = false
    const sk = dbRef.current.sk
    const groups = dbRef.current.chats.filter((c) => !isDm(c))
    const closers = []

    const store = (chatId, ev, payload) => {
      if (payload.ty) {
        const age = Math.floor(Date.now() / 1000) - (ev.created_at || 0)
        if (age > 30) return
        setTyping((t) => ({ ...t, [ev.pubkey]: { n: payload.n || 'Кто-то', until: Date.now() + 4500 } }))
        return
      }
      if (payload.gav) {
        setDb((s) => ({ ...s, chats: s.chats.map((c) => (c.id === chatId ? { ...c, avatar: payload.gav } : c)) }))
        return
      }
      if (payload.x) triggerFx(payload.x)
      if ((payload.x || payload.a?.length || payload.st) && ev.pubkey !== pub) {
        const age = Math.floor(Date.now() / 1000) - (ev.created_at || 0)
        if (age < 120) {
          setPresence((prev) => ({ ...prev, [ev.pubkey]: Date.now() }))
          setDb((s) => {
            const prev = (s.lastSeen || {})[ev.pubkey] || 0
            if (Date.now() - prev < 20000) return s
            return { ...s, lastSeen: { ...(s.lastSeen || {}), [ev.pubkey]: Date.now() } }
          })
        }
      }
      if (payload.rd) {
        setDb((s) => {
          const msgs = { ...s.msgs }
          for (const [id, m] of Object.entries(msgs)) if (m.chatId === chatId && m.rd && m.pub === ev.pubkey) delete msgs[id]
          msgs[ev.id] = { id: ev.id, chatId, pub: ev.pubkey, at: ev.created_at * 1000, sent: true, rd: payload.rd }
          return { ...s, msgs }
        })
        return
      }
      setDb((s) => {
        if (s.msgs[ev.id]) return s
        const unread = { ...(s.unread || {}) }
        if (ev.pubkey !== pub && activeRef.current !== chatId && !payload.re && !payload.del && !payload.ed && payload.pin === undefined && !payload.ty && !payload.rd) unread[chatId] = (unread[chatId] || 0) + 1
        const avatars = payload.av ? { ...(s.avatars || {}), [ev.pubkey]: payload.av } : s.avatars
        return { ...s, avatars, unread, msgs: { ...s.msgs, [ev.id]: { id: ev.id, chatId, pub: ev.pubkey, at: ev.created_at * 1000, sent: true, ...payload } } }
      })
      if (payload.av && !payload.x && !payload.a && !payload.st) {
        setDb((s) => ({ ...s, avatars: { ...(s.avatars || {}), [ev.pubkey]: payload.av } }))
        return
      }
      if (payload.rd) return
      const isMsg = !payload.re && !payload.del && !payload.ed && payload.pin === undefined && !payload.ty && !payload.gav && (payload.x || payload.a?.length || payload.st)
      if (ev.pubkey !== pub && isMsg) {
        setTyping((t) => { if (!t[ev.pubkey]) return t; const c = { ...t }; delete c[ev.pubkey]; return c })
        const c = dbRef.current.chats.find((x) => x.id === chatId)
        if (activeRef.current !== chatId) {
          flash(`${payload.n || 'Сообщение'}${c ? ' · ' + c.name : ''}: ${(payload.x || 'вложение').slice(0, 50)}`)
          if (!c || !c.muted) beep()
        }
        showNotify(chatId, payload)
      }
      if (ev.pubkey !== pub && activeRef.current === chatId) sendRead()
    }

    if (groups.length) {
      closers.push(pool.subscribeMany(activeRelays(), { kinds: [1], '#t': groups.map((c) => c.id), limit: 500 }, {
        onevent: async (ev) => {
          if (dead || dbRef.current.msgs[ev.id]) return
          const t = ev.tags.find((x) => x[0] === 't')?.[1]
          const chat = dbRef.current.chats.find((c) => c.id === t && !isDm(c))
          if (!chat) return
          try {
            let key = keyCache.current.get(chat.id)
            if (!key) { key = await importKey(chat.key); keyCache.current.set(chat.id, key) }
            const p = await open(key, ev.content)
            if (!p || (p.g && p.g !== chat.id)) return
            store(chat.id, ev, { n: p.n, x: p.x, a: p.a, r: p.r, re: p.re, e: p.e, del: p.del, ed: p.ed, pin: p.pin, ty: p.ty, rd: p.rd, rdm: p.rdm, av: p.av, sr: p.sr })
          } catch {}
        }
      }))
    }

    closers.push(pool.subscribeMany(activeRelays(), { kinds: [4], '#p': [pub], limit: 300 }, {
      onevent: (ev) => { handleDmEvent(ev) }
    }))

    closers.push(pool.subscribeMany(activeRelays(), { kinds: [4], authors: [pub], limit: 300 }, {
      onevent: async (ev) => {
        if (dead || dbRef.current.msgs[ev.id]) return
        const peer = ev.tags.find((t) => t[0] === 'p')?.[1]
        if (!peer) return
        try {
          const p = JSON.parse(await nip04Decrypt(sk, peer, ev.content))
          if (p.story) { ingestStory(peer, p.story, ev.created_at * 1000); return }
          if (p.storySeen) { storyViewedBy(p.storySeen, peer); return }
          if (p.storyDel) {
            setDb((s) => ({ ...s, stories: (s.stories || []).filter((x) => x.id !== p.storyDel) }))
            return
          }
          if (p.inv || p.ty || p.call || p.pr || p.chess) return
          const chatId = dmId(peer)
          setDb((s) => {
            if (s.msgs[ev.id]) return s
            const chats = s.chats.some((c) => c.id === chatId)
              ? s.chats
              : [{ id: chatId, type: 'dm', peer, name: p.n || short(peer), auto: true, ts: Date.now() }, ...s.chats]
            return { ...s, chats, msgs: { ...s.msgs, [ev.id]: { id: ev.id, chatId, pub: ev.pubkey, at: ev.created_at * 1000, sent: true, n: p.n, u: p.u, x: p.x, a: p.a, st: p.st, r: p.r, re: p.re, e: p.e, del: p.del, ed: p.ed, pin: p.pin, rd: p.rd, rdm: p.rdm, av: p.av, gav: p.gav, fwd: p.fwd, sr: p.sr } } }
          })
        } catch {}
      }
    }))

    const knownPubs = [...new Set(Object.values(dbRef.current.msgs).filter((m) => m.pub && m.pub !== pub).map((m) => m.pub))]
    if (knownPubs.length) {
      const since = Math.floor((Date.now() - 30 * 24 * 3600 * 1000) / 1000)
      closers.push(pool.subscribeMany(activeRelays(), { kinds: [1, 4], authors: knownPubs, since, limit: 500 }, {
        onevent: (ev) => {
          if (dead || dbRef.current.msgs[ev.id]) return
          for (const chat of dbRef.current.chats) {
            if (isDm(chat)) {
              if (ev.kind === 4 && (ev.pubkey === chat.peer || ev.tags.some((t) => t[0] === 'p' && t[1] === chat.peer))) { ingest(chat, ev); break }
            } else {
              ingest(chat, ev)
            }
          }
        }
      }))
    }

    // Connection indicator: green only when at least one relay is really connected.
    let connected = false
    const markOnline = () => { if (!connected && !dead) { connected = true; setOnline(true) } }
    Promise.allSettled(activeRelays().map((r) => pool.ensureRelay(r))).then((rs) => { if (rs.some((x) => x.status === 'fulfilled')) markOnline() }).catch(() => {})
    const connTimer = setInterval(() => {
      try { for (const [, c] of pool.listConnectionStatus()) { if (c) { markOnline(); return } } } catch {}
    }, 1000)
    const fallback = setTimeout(markOnline, 8000)
    return () => { dead = true; clearInterval(connTimer); clearTimeout(fallback); closers.forEach((c) => c.close()) }
  }, [pub, chatsKey, netTick])

  // outbox
  useEffect(() => {
    let busy = false
    const flush = async () => {
      if (busy) return
      const list = dbRef.current.outbox || []
      if (!list.length) return
      busy = true
      const done = []
      const failed = []
      for (const ev of list) {
        const n = attemptsRef.current[ev.id] || 0
        if (n >= 8) continue
        attemptsRef.current[ev.id] = n + 1
        try {
          const chat = chatForEvent(ev)
          const queued = chat ? await queueEventForChat(ev, chat).catch(() => false) : false
          const ok = await publishFirst(ev).catch(() => 0)
          if (queued || ok > 0) done.push(ev.id)
          else if (n + 1 >= 8) failed.push(ev.id)
        } catch {
          if (n + 1 >= 8) failed.push(ev.id)
        }
      }
      busy = false
      if (done.length || failed.length) setDb((s) => ({
        ...s,
        outbox: (s.outbox || []).filter((e) => !done.includes(e.id)),
        msgs: Object.fromEntries(Object.entries(s.msgs).map(([k, v]) => [k, done.includes(k) ? { ...v, sent: true, failed: false } : failed.includes(k) ? { ...v, failed: true } : v]))
      }))
    }
    flush()
    const iv = setInterval(flush, 8000)
    const onOnline = () => flush()
    const onVis = () => { if (document.visibilityState === 'visible') flush() }
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVis)
    return () => { clearInterval(iv); window.removeEventListener('online', onOnline); document.removeEventListener('visibilitychange', onVis) }
  }, [])

  useEffect(() => {
    let dead = false
    const load = () => fetch(WORKER + '/status').then((r) => (r.ok ? r.json() : null)).then((d) => { if (!dead && d) setMaint(d.maint ? (d.msg || 'Ведутся технические работы') : '') }).catch(() => {})
    load()
    const iv = setInterval(load, 300000)
    const onVis = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', onVis)
    return () => { dead = true; clearInterval(iv); document.removeEventListener('visibilitychange', onVis) }
  }, [])

  useEffect(() => {
    if (!activeId) return
    const iv = setInterval(() => setPresenceTick((x) => x + 1), 8000)
    return () => clearInterval(iv)
  }, [activeId])

  useEffect(() => {
    if (!db.sk) return
    sendPresence()
    const iv = setInterval(sendPresence, 12000)
    const onVis = () => { if (document.visibilityState === 'visible') sendPresence(); else sendPresence(true) }
    document.addEventListener('visibilitychange', onVis)
    return () => { clearInterval(iv); document.removeEventListener('visibilitychange', onVis) }
  }, [db.sk])

  useEffect(() => {
    const iv = setInterval(() => {
      setTyping((t) => {
        const now = Date.now()
        const entries = Object.entries(t).filter(([, v]) => v.until > now)
        if (entries.length === Object.keys(t).length) return t
        return Object.fromEntries(entries)
      })
    }, 2500)
    return () => clearInterval(iv)
  }, [])

  useEffect(() => {
    if (!activeId || !db.sk) return
    const t = setTimeout(() => sendRead(), 400)
    const iv = setInterval(() => sendRead(), 10000)
    return () => { clearTimeout(t); clearInterval(iv) }
  }, [activeId])

  useEffect(() => {
    if (!db.sk) return
    initNativePush()
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') registerPush(db.sk).catch(() => {})
  }, [db.sk])

  // Active sessions: register this device and refresh "last seen" every 10 min.
  useEffect(() => {
    if (!pub || !db.sk) return
    let dead = false
    let last = 0
    const ping = (force) => {
      if (dead) return
      const now = Date.now()
      if (!force && now - last < 10 * 60 * 1000) return
      last = now
      try {
        const target = WORKER + '/sessions/register'
        const info = getDeviceInfo()
        fetch(target, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: nip98Header(target, 'POST', dbRef.current.sk) },
          body: JSON.stringify({ id: getDeviceId(), ...info })
        }).catch(() => {})
      } catch {}
    }
    ping(true)
    const iv = setInterval(() => ping(false), 60000)
    const onVis = () => { if (document.visibilityState === 'visible') ping(false) }
    const onOnline = () => ping(false)
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('online', onOnline)
    return () => {
      dead = true
      clearInterval(iv)
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('online', onOnline)
    }
  }, [pub, db.sk])

  useEffect(() => {
    const on = () => setNetOnline(true)
    const off = () => setNetOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  // Android hardware back button -> in-app navigation (like Telegram).
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    let handle = null
    CapApp.addListener('backButton', () => { try { if (backRef.current) backRef.current() } catch {} })
      .then((h) => { handle = h })
      .catch(() => {})
    return () => { try { if (handle) handle.remove() } catch {} }
  }, [])

  useEffect(() => {
    if (!incoming) return
    const t = setTimeout(() => {
      if (incoming) {
        try { dismissedCallsRef.current.add(incoming.id) } catch {}
        callIdRef.current = incoming.cid || callIdRef.current
        markCallEnded(callIdRef.current)
        sendSignal(incoming.peer, { t: 'decline', cid: callIdRef.current })
        sendSelfSignal({ t: 'end', cid: callIdRef.current })
        cleanupCall()
      }
    }, 45000)
    return () => clearTimeout(t)
  }, [incoming?.id])

  useEffect(() => {
    if (!call || call.state !== 'outgoing') return
    const t = setTimeout(() => {
      if (callRef.current && callRef.current.state === 'outgoing') {
        try { sendSignal(callRef.current.peer, { t: 'end' }) } catch {}
        flash('Нет ответа')
        cleanupCall()
      }
    }, 45000)
    return () => clearTimeout(t)
  }, [call?.state, call?.peer])

  // Safety net: if a live subscription missed the call offer (relay hiccup), poll for recent call signals.
  useEffect(() => {
    if (!pub || !db.sk) return
    let dead = false
    const poll = async () => {
      if (dead || callRef.current || incomingRef.current) return
      try {
        const since = Math.floor(Date.now() / 1000) - 150
        const evs = await pool.querySync(activeRelays(), { kinds: [4], '#p': [pub], since, limit: 40 })
        for (const ev of evs) {
          if (dead) return
          if (ev.pubkey === pub) continue
          try {
            const p = JSON.parse(await nip04Decrypt(dbRef.current.sk, ev.pubkey, ev.content))
            if (!p || !p.call) continue
            ingestCall(ev, p)
          } catch {}
        }
      } catch {}
    }
    const iv = setInterval(poll, 8000)
    poll()
    return () => { dead = true; clearInterval(iv) }
  }, [pub, db.sk])

  // Reliable call signaling through our worker (works even if Nostr relays are flaky).
  useEffect(() => {
    if (!pub || !db.sk) return
    let dead = false
    let busy = false
    // Only signals received after this app session started; prevents an old offer
    // from ringing the phone again when the app is reopened.
    let since = Date.now() - 15000
    const poll = async () => {
      if (dead || busy || workerHeld()) return
      busy = true
      try {
        const target = WORKER + '/call/poll'
        const res = await fetch(target, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: nip98Header(target, 'POST', dbRef.current.sk) }, body: JSON.stringify({ since }) })
        workerNote(res)
        if (res.ok) {
          const d = await res.json()
          const items = d.items || []
          for (const it of items) {
            if (dead) break
            if (!it || !it.sig || !it.from) continue
            const q = Number(it.qts) || Number(it.ts) || Date.now()
            if (q > since) since = q
            if (it.from === pub) { handleSelfCallSignal(it.sig); continue }
            const ev = { id: 'w' + (it.i || it.ts), pubkey: it.from, created_at: Math.floor((it.ts || Date.now()) / 1000) }
            ingestCall(ev, { n: it.n, i: it.i, call: it.sig })
          }
          // Drain a burst quickly instead of waiting for the next tick.
          if (items.length && !dead) setTimeout(poll, 700)
        }
      } catch {}
      busy = false
    }
    const iv = setInterval(() => { if (document.visibilityState === 'visible') poll() }, 8000)
    poll()
    const onVis = () => { if (document.visibilityState === 'visible') poll() }
    document.addEventListener('visibilitychange', onVis)
    return () => { dead = true; clearInterval(iv); document.removeEventListener('visibilitychange', onVis) }
  }, [pub, db.sk])

  // Reliable DM delivery: pull messages queued on our worker (works even if relays are flaky).
  useEffect(() => {
    if (!pub || !db.sk) return
    let dead = false
    let busy = false
    const cursorKey = 'ms.msgCursor.' + pub
    const poll = async () => {
      if (dead || busy || workerHeld()) return
      busy = true
      try {
        const target = WORKER + '/msg/poll'
        let since = Number(localStorage.getItem(cursorKey) || 0) || 0
        const res = await fetch(target, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: nip98Header(target, 'POST', dbRef.current.sk) }, body: JSON.stringify({ since }) })
        workerNote(res)
        if (res.ok) {
          const d = await res.json()
          const items = d.items || []
          for (const ev of items) {
            if (dead) break
            if (!ev || !ev.id || !ev.pubkey) continue
            if (ev.kind === 1) {
              // Group/channel events also travel through the worker queue.
              const t = (ev.tags || []).find((x) => x[0] === 't')?.[1]
              const chat = t ? dbRef.current.chats.find((c) => c.id === t && !isDm(c)) : null
              if (chat) {
                const p = await ingest(chat, ev, true)
                if (p && ev.pubkey !== pub && activeRef.current !== chat.id) {
                  flash(`${p.n || 'Сообщение'}: ${(p.x || 'вложение').slice(0, 50)}`)
                  const c = dbRef.current.chats.find((x) => x.id === chat.id)
                  if (!c || !c.muted) beep()
                  showNotify(chat.id, p)
                }
              }
            } else {
              await handleDmEvent(ev)
            }
            const q = Number(ev.qts) || (Number(ev.created_at) || 0) * 1000
            if (q > since) { since = q; try { localStorage.setItem(cursorKey, String(q)) } catch {} }
          }
          // Drain a burst quickly instead of waiting for the next tick.
          if (items.length && !dead) setTimeout(poll, 700)
        }
      } catch {}
      busy = false
    }
    const iv = setInterval(() => { if (document.visibilityState === 'visible') poll() }, 5000)
    poll()
    const onVis = () => { if (document.visibilityState === 'visible') poll() }
    const onOnline = () => poll()
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('online', onOnline)
    return () => { dead = true; clearInterval(iv); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('online', onOnline) }
  }, [pub, db.sk])

  // Chess: mark game updates as seen while the Games tab is open.
  useEffect(() => {
    if (tab !== 'games') return
    setDb((s) => {
      const games = s.games || {}
      let changed = false
      const next = {}
      for (const [id, g] of Object.entries(games)) {
        if (g.seen === false) { next[id] = { ...g, seen: true }; changed = true } else next[id] = g
      }
      return changed ? { ...s, games: next } : s
    })
  }, [tab])

  // Chess: position evaluation for the white/black bar (runs async after a move).
  useEffect(() => {
    if (!chessId) return
    const g = (db.games || {})[chessId]
    if (!g) return
    let dead = false
    setEvalById((s) => (s[chessId]?.busy ? s : { ...s, [chessId]: { ...(s[chessId] || {}), busy: true } }))
    const t = setTimeout(() => {
      try {
        const c = chessFromMoves(g.moves, g.fen)
        const cp = analyze(c, 2)
        if (!dead) setEvalById((s) => ({ ...s, [chessId]: { cp, share: whiteShare(cp), busy: false } }))
      } catch {
        if (!dead) setEvalById((s) => ({ ...s, [chessId]: { cp: 0, share: 0.5, busy: false } }))
      }
    }, 40)
    return () => { dead = true; clearTimeout(t) }
  }, [chessId, (db.games || {})[chessId]?.moves?.length, (db.games || {})[chessId]?.status])

  // Opening a game, or coming back to the app, asks the opponent for its latest
  // state. A single lost move used to leave both players waiting forever; this
  // repairs the game from whichever side has more moves.
  const gameSyncRef = useRef('')
  useEffect(() => {
    if (!chessId || !pub) return
    const g = (db.games || {})[chessId]
    if (!g || g.status !== 'active') return
    let timer = null
    const sendSync = () => {
      // Read the position at send time, not at effect time: otherwise the
      // periodic resync would send the board as it was when the game opened.
      const gg = (dbRef.current.games || {})[chessId] || g
      if (!gg || gg.status !== 'active') return
      try {
        if (gg.type === 'ttt') sendGame(gg.peer, 'ttt', { t: 'sync', id: gg.id, board: gg.board || [], turn: gg.turn, status: gg.status, result: gg.result || null }, gg.peerName)
        else if (gg.type === 'words') sendGame(gg.peer, 'words', { t: 'sync', id: gg.id, chain: gg.chain || [], turn: gg.turn, status: gg.status }, gg.peerName)
        else sendChess(gg.peer, { t: 'sync', id: gg.id, moves: gg.moves || [], fen: gg.fen, status: gg.status, result: gg.result || null, reason: gg.reason || null }, gg.peerName)
      } catch {}
    }
    const schedule = () => {
      if (timer) return
      timer = setTimeout(() => { timer = null; sendSync() }, 700)
    }
    if (gameSyncRef.current !== chessId) { gameSyncRef.current = chessId; schedule() }
    // Both players may sit in the game while a move is lost on the relay.
    // A quiet sync every 45 s heals that without any visible chat messages.
    const iv = setInterval(() => {
      if (document.visibilityState === 'visible') schedule()
    }, 45000)
    const onVis = () => { if (document.visibilityState === 'visible') schedule() }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      if (timer) clearTimeout(timer)
      clearInterval(iv)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [chessId, (db.games || {})[chessId]?.status, pub])

  // Reopening the same game must ask for a resync again.
  useEffect(() => { if (!chessId) gameSyncRef.current = '' }, [chessId])

  // Chess: Elo rating update, applied exactly once per finished game.
  useEffect(() => {
    const games = db.games || {}
    const ratings = { ...(db.ratings || {}) }
    let changed = false
    const next = { ...games }
    for (const [id, g0] of Object.entries(games)) {
      let g = g0
      // Repair games finished by an older build whose status was rolled back.
      if (g.result && g.status !== 'finished' && g.result !== 'declined') {
        g = { ...g, status: 'finished', finishedAt: g.finishedAt || Date.now() }
        next[id] = g
        changed = true
      }
      if (g.status !== 'finished' || g.rated || !g.result || g.result === 'declined') continue
      const me = ratings[pub] || 1200
      const opp = g.oppRating || ratings[g.peer] || 1200
      let score = 0.5
      if (g.result === '1-0') score = g.color === 'w' ? 1 : 0
      else if (g.result === '0-1') score = g.color === 'b' ? 1 : 0
      const K = 28
      const exp = 1 / (1 + Math.pow(10, (opp - me) / 400))
      const delta = Math.round(K * (score - exp))
      ratings[pub] = me + delta
      ratings[g.peer] = opp - delta
      next[id] = { ...g, rated: true, ratingDelta: delta, myRatingAfter: me + delta }
      changed = true
    }
    if (changed) setDb((s) => ({ ...s, ratings, games: next }))
  }, [db.games, pub])

  // Ringtone melody: loops while there is an incoming call (and a soft dial tone while calling out).
  useEffect(() => {
    if (incoming) { startRing('incoming'); try { navigator.vibrate?.([400, 250, 400, 250, 400]) } catch {} }
    else if (call && call.state === 'outgoing') startRing('outgoing')
    else stopRing()
    return () => stopRing()
  }, [incoming?.id, call?.state])

  useEffect(() => {
    if (!call || call.state !== 'active') return
    const iv = setInterval(() => setCallSec(Math.floor((Date.now() - (call.startedAt || Date.now())) / 1000)), 1000)
    return () => clearInterval(iv)
  }, [call?.state, call?.startedAt])

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    const onMsg = (e) => { if (e.data?.openChat) { openChat(e.data.openChat) } else if (e.data?.refresh) { setNetTick((t) => t + 1) } }
    navigator.serviceWorker.addEventListener('message', onMsg)
    return () => navigator.serviceWorker.removeEventListener('message', onMsg)
  }, [])

  function persistDraft(v) {
    const id = activeRef.current
    if (!id) return
    setDb((s) => ({ ...s, drafts: { ...(s.drafts || {}), [id]: { t: v, at: Date.now() } } }))
  }

  function saveDraft(v) {
    clearTimeout(draftTimer.current)
    draftTimer.current = setTimeout(() => {
      const id = activeRef.current
      if (!id) return
      setDb((s) => ({ ...s, drafts: { ...(s.drafts || {}), [id]: { t: v, at: Date.now() } } }))
    }, 500)
  }

  function clearDraft(id) {
    clearTimeout(draftTimer.current)
    setDb((s) => {
      const drafts = { ...(s.drafts || {}) }
      delete drafts[id]
      return { ...s, drafts }
    })
  }

  async function initNativePush() {
    if (!Capacitor.isNativePlatform()) return
    try {
      const { PushNotifications } = await import('@capacitor/push-notifications')
      let perm = await PushNotifications.checkPermissions()
      if (perm.receive !== 'granted') perm = await PushNotifications.requestPermissions()
      if (perm.receive !== 'granted') return
      try { await PushNotifications.removeAllListeners() } catch {}
      PushNotifications.addListener('registration', (t) => {
        if (dbRef.current.sk) registerFcmToken(dbRef.current.sk, t.value).catch(() => {})
      })
      PushNotifications.addListener('registrationError', () => {})
      PushNotifications.addListener('pushNotificationActionPerformed', (a) => {
        const chatId = a && a.notification && a.notification.data && a.notification.data.chatId
        setNetTick((t) => t + 1)
        if (chatId) openChat(chatId)
      })
      PushNotifications.addListener('pushNotificationReceived', () => { setNetTick((t) => t + 1) })
      await PushNotifications.register()
    } catch {}
  }

  async function checkPushStatus() {
    try {
      if (!db.sk) return
      const perm = typeof Notification !== 'undefined' ? Notification.permission : 'нет'
      const s = await pushStatus(db.sk)
      flash(`Разрешение: ${perm} · сайт: ${s.web || 0} · Android: ${s.fcm || 0}`)
    } catch { flash('Не удалось проверить') }
  }

  async function enableNotifications() {
    try {
      // Android WebView never reports Notification.permission as granted, so for
      // the native app ask the real system state and open the system screen.
      if (Capacitor.isNativePlatform()) {
        try {
          const cur = await Perms.notifications()
          if (cur && cur.granted) {
            setNotifGranted(true)
            await initNativePush()
            flash('Уведомления уже включены')
            try { await Perms.openNotificationSettings() } catch {}
            return
          }
          const r = await Perms.requestNotifications()
          if (r && r.granted) {
            setNotifGranted(true)
            await initNativePush()
            flash('Уведомления включены')
            return
          }
          flash('Разреши уведомления в настройках системы')
          try { await Perms.openNotificationSettings() } catch {}
          return
        } catch {}
      }
      if (!('Notification' in window)) return flash('Уведомления не поддерживаются')
      const p = await Notification.requestPermission()
      if (p === 'granted') {
        setNotifGranted(true)
        setDb((s) => ({ ...s, notify: true }))
        await registerPush(dbRef.current.sk)
        await initNativePush()
        if (navigator.serviceWorker?.ready) {
          const reg = await navigator.serviceWorker.ready
          reg.showNotification('Уведомления включены', { body: 'Теперь ты узнаешь о новых сообщениях', icon: 'icon.svg' })
        }
        flash('Уведомления включены')
      } else if (p === 'denied') flash('Уведомления заблокированы в браузере — разреши их в настройках сайта')
      else flash('Разрешение не выдано')
    } catch { flash('Не удалось включить') }
  }

  function showNotify(chatId, payload) {
    try {
      // On Android the Firebase service draws the rich notification (with
      // inline reply). The WebView cannot show system notifications anyway.
      if (Capacitor.isNativePlatform()) return
      if (activeRef.current === chatId && document.visibilityState === 'visible') return
      if (!('Notification' in window) || Notification.permission !== 'granted') return
      const chat = dbRef.current.chats.find((c) => c.id === chatId)
      if (!chat || chat.muted || dbRef.current.notify === false) return
      const body = (payload.x || (payload.a?.length ? 'вложение' : '')).slice(0, 120)
      const title = `${payload.n || 'Сообщение'}${chat.name ? ' · ' + chat.name : ''}`
      const opts = { body, tag: chatId, icon: 'icon.svg', data: { chatId } }
      if (navigator.serviceWorker && navigator.serviceWorker.controller) {
        navigator.serviceWorker.ready
          .then((reg) => reg.showNotification(title, opts))
          .catch(() => { try { new Notification(title, opts) } catch {} })
      } else {
        try { new Notification(title, opts) } catch {}
      }
    } catch {}
  }

  function setChatFlag(chat, key) {
    setDb((s) => ({ ...s, chats: s.chats.map((c) => (c.id === chat.id ? { ...c, [key]: !c[key] } : c)) }))
    setSheetChat(null)
  }

  function clearHistory(chat) {
    if (!confirm('Очистить историю на этом устройстве? У других участников сообщения останутся.')) return
    setDb((s) => ({
      ...s,
      msgs: Object.fromEntries(Object.entries(s.msgs).filter(([, m]) => m.chatId !== chat.id))
    }))
    setSheetChat(null)
  }

  function deleteChat(chat) {
    if (!confirm('Удалить чат с этого устройства? Сообщения останутся у других участников.')) return
    setDb((s) => {
      const msgs = Object.fromEntries(Object.entries(s.msgs).filter(([, m]) => m.chatId !== chat.id))
      const drafts = { ...(s.drafts || {}) }
      delete drafts[chat.id]
      return { ...s, chats: s.chats.filter((c) => c.id !== chat.id), msgs, drafts }
    })
    setSheetChat(null)
    if (activeId === chat.id) { setActiveId(null); setView('list') }
  }

  async function sendSticker(emoji) {
    setStickerOpen(false)
    sfx('pop')
    await sendRaw({ n: db.name || 'Без имени', u: db.username || '', ts: Date.now(), i: randomId(6), st: emoji })
  }

  async function onPickSticker(e) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setBusy('Готовим стикер…')
    try {
      const { blob } = await compressImage(f, 512, 0.9)
      const up = await uploadEncrypted(blob, db.sk)
      storeBlob(up.path, blob)
      setBusy('')
      await send('', [{ kind: 'sticker', ...up, name: 'sticker', mime: blob.type || 'image/jpeg', size: blob.size }])
    } catch {
      setBusy('')
      flash('Не удалось сделать стикер')
    }
  }

  async function sendPresence(off = false) {
    const st = dbRef.current
    if (!st.sk) return
    const peers = st.chats.filter((c) => c.type === 'dm' && c.peer).map((c) => c.peer)
    if (!peers.length) return
    const now = Math.floor(Date.now() / 1000)
    const payload = JSON.stringify({ n: st.name || '', ts: Date.now(), pr: 1, ...(off ? { off: 1 } : {}) })
    for (const peer of peers) {
      try {
        const content = await nip04Encrypt(st.sk, peer, payload)
        const ev = finalizeEvent({
          kind: 4,
          created_at: now,
          tags: [['p', peer], ['expiration', String(now + 120)]],
          content
        }, hexToBytes(st.sk))
        publish(ev).catch(() => {})
      } catch {}
    }
  }

  function markCallEnded(cid) {
    if (!cid) return
    const now = Date.now()
    endedCallsRef.current.set(cid, now)
    if (endedCallsRef.current.size > 80) {
      for (const [k, t] of endedCallsRef.current) if (now - t > 10 * 60 * 1000) endedCallsRef.current.delete(k)
    }
  }

  function callWasEnded(cid) {
    if (!cid) return false
    const t = endedCallsRef.current.get(cid)
    return !!t && Date.now() - t < 10 * 60 * 1000
  }

  // Tell the *other devices of this account* that a call changed state.
  // Goes through the worker call queue (reliable, no relays/VPN needed).
  function sendSelfSignal(obj) {
    if (!dbRef.current.sk || !pub) return
    try {
      const cid = obj.cid || callIdRef.current || ''
      const sig = { ...obj, cid, dev: getDeviceId() }
      const target = WORKER + '/call/send'
      fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: nip98Header(target, 'POST', dbRef.current.sk) },
        body: JSON.stringify({ to: pub, n: dbRef.current.name || '', i: randomId(6), sig })
      }).catch(() => {})
    } catch {}
  }

  // A call state change made on another device of the same account.
  function handleSelfCallSignal(sig) {
    if (!sig) return
    if (sig.dev && sig.dev === getDeviceId()) return
    const cid = sig.cid || ''
    if (sig.t === 'active') {
      const inc = incomingRef.current
      if (inc && (!cid || !inc.cid || inc.cid === cid)) {
        try { dismissedCallsRef.current.add(inc.id) } catch {}
        cleanupCall()
      }
      return
    }
    if (sig.t === 'end' || sig.t === 'decline') {
      const cur = callRef.current
      const inc = incomingRef.current
      const curCid = callIdRef.current || ''
      if (cid && curCid && cid !== curCid) return
      if (cid && !curCid && inc && inc.cid && cid !== inc.cid) return
      if (cur || inc) {
        if (inc) { try { dismissedCallsRef.current.add(inc.id) } catch {} }
        markCallEnded(cid)
        cleanupCall()
      }
    }
  }

  function queueEvent(to, ev) {
    if (!to || !ev || !ev.id) return Promise.resolve(false)
    const target = WORKER + '/msg/send'
    const body = JSON.stringify({ to, ev })
    const send = () => {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 15000)
      return fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: nip98Header(target, 'POST', dbRef.current.sk) },
        body,
        signal: ctrl.signal
      }).then((r) => r.ok).catch(() => false).finally(() => clearTimeout(timer))
    }
    // One quick retry: mobile networks (especially without VPN) drop the first
    // request often. The server dedups by event id, so a retry is safe.
    return send().then((ok) => ok || new Promise((res) => setTimeout(() => send().then(res), 900)))
  }

  function groupRecipients(chatId) {
    const pubs = new Set()
    for (const m of Object.values(dbRef.current.msgs)) {
      if (m.chatId === chatId && m.pub) pubs.add(m.pub)
    }
    if (pub) pubs.add(pub)
    return [...pubs]
  }

  // Queue a signed event on the worker for every known recipient (group/channel too).
  function queueEventForChat(ev, chat) {
    if (!ev || !ev.id || !chat) return Promise.resolve(false)
    if (isDm(chat)) return queueEvent(chat.peer, ev)
    if (chat.type === 'saved') return Promise.resolve(false)
    const recips = groupRecipients(chat.id)
    return Promise.all(recips.map((to) => queueEvent(to, ev))).then((r) => r.some(Boolean)).catch(() => false)
  }

  function chatForEvent(ev) {
    if (!ev || !Array.isArray(ev.tags)) return null
    if (ev.kind === 4) {
      const peer = ev.tags.find((t) => t[0] === 'p')?.[1]
      if (!peer) return null
      return dbRef.current.chats.find((c) => c.id === dmId(peer)) || { id: dmId(peer), type: 'dm', peer }
    }
    if (ev.kind === 1) {
      const id = ev.tags.find((t) => t[0] === 't')?.[1]
      return id ? (dbRef.current.chats.find((c) => c.id === id) || null) : null
    }
    return null
  }

  async function sendSignal(peer, obj) {
    if (!db.sk || !peer) return
    try {
      const i = randomId(6)
      const cid = obj.cid || callIdRef.current || ''
      const call = cid ? { ...obj, cid } : { ...obj }
      const payload = { n: db.name || '', ts: Date.now(), i, call }
      const content = await nip04Encrypt(db.sk, peer, JSON.stringify(payload))
      const ev = finalizeEvent({ kind: 4, created_at: Math.floor(Date.now() / 1000), tags: [['p', peer]], content }, hexToBytes(db.sk))
      // Reliable channel through our worker first — do not wait for public relays.
      try {
        const target = WORKER + '/call/send'
        fetch(target, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: nip98Header(target, 'POST', dbRef.current.sk) },
          body: JSON.stringify({ to: peer, n: db.name || '', i, sig: call })
        }).catch(() => {})
      } catch {}
      const ok = await publishFirst(ev).catch(() => 0)
      const repeats = obj.t === 'offer' ? [1200, 3000, 6000, 10000] : ok === 0 ? [1200, 3000] : []
      for (const d of repeats) setTimeout(() => { publishFirst(ev).catch(() => {}) }, d)
    } catch {}
  }

  const iceServersRef = useRef([
    // Cloudflare + a Russian STUN server: both answer without a VPN. Google's
    // STUN is often unreachable from RU mobile networks and only delayed ICE.
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:stun.sipnet.ru:3478' },
    { urls: 'stun:stun.flashdance.cx:3478' }
  ])
  const iceFetchedRef = useRef(0)
  async function ensureIce() {
    if (Date.now() - iceFetchedRef.current < 6 * 3600 * 1000) return
    const target = WORKER + '/turn'
    try {
      const res = await fetch(target, { method: 'POST', headers: { Authorization: nip98Header(target, 'POST', dbRef.current.sk) } })
      if (res.ok) {
        const d = await res.json()
        if (d && d.iceServers && d.iceServers.urls) {
          iceServersRef.current = [d.iceServers, { urls: 'stun:stun.cloudflare.com:3478' }]
          iceFetchedRef.current = Date.now()
        }
      }
    } catch {}
  }

  function makePc(peer) {
    const pc = new RTCPeerConnection({
      iceServers: iceServersRef.current,
      iceCandidatePoolSize: 4,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require'
    })
    try { window.__ms_pc = pc } catch {}
    pc.onconnectionstatechange = () => {
      const st = pc.connectionState
      if (st === 'connected') sfx('connect')
      setCall((c) => (c ? { ...c, conn: st, ...(st === 'connected' ? { state: 'active', startedAt: c.startedAt || Date.now() } : {}) } : c))
      if (st === 'failed') { flash('Соединение не установилось'); cleanupCall() }
    }
    pc.onicecandidate = (e) => { if (e.candidate) sendSignal(peer, { t: 'ice', c: e.candidate }) }
    pc.oniceconnectionstatechange = () => {
      const s = pc.iceConnectionState
      if ((s === 'failed' || s === 'disconnected') && !pc.__iceRestart) {
        pc.__iceRestart = true
        try { pc.restartIce() } catch {}
        setTimeout(() => { try { pc.__iceRestart = false } catch {} }, 10000)
      }
    }
    pc.onnegotiationneeded = async () => {
      try {
        if (pcRef.current !== pc || !pc.remoteDescription || pc.signalingState !== 'stable') return
        const offer = await pc.createOffer({ iceRestart: true })
        await pc.setLocalDescription(offer)
        await sendSignal(peer, { t: 'offer', sdp: pc.localDescription.sdp, video: !!(callRef.current && callRef.current.video) })
      } catch {}
    }
    pc.ontrack = (e) => {
      if (!remoteStreamRef.current) remoteStreamRef.current = new MediaStream()
      remoteStreamRef.current.addTrack(e.track)
      setRemoteStream(remoteStreamRef.current)
      if (e.track.kind === 'audio') {
        try {
          const a = remoteAudioRef.current || new Audio()
          remoteAudioRef.current = a
          a.srcObject = remoteStreamRef.current
          a.autoplay = true
          a.play().catch(() => {})
        } catch {}
      }
      if (e.track.kind === 'video') {
        try { if (remoteAudioRef.current) { remoteAudioRef.current.pause(); remoteAudioRef.current = null } } catch {}
      }
    }
    return pc
  }

  function tuneSenders(pc) {
    for (const s of pc.getSenders()) {
      try {
        const kind = s.track && s.track.kind
        const p = s.getParameters()
        p.encodings = p.encodings && p.encodings.length ? p.encodings : [{}]
        if (kind === 'audio') p.encodings[0].maxBitrate = 64000
        if (kind === 'video') {
          p.encodings[0].maxBitrate = 1000000
          p.encodings[0].maxFramerate = 24
          try { p.degradationPreference = 'balanced' } catch {}
        }
        s.setParameters(p).catch(() => {})
      } catch {}
    }
  }

  function cleanupCall() {
    try { pcRef.current?.close() } catch {}
    pcRef.current = null
    try { localStreamRef.current?.getTracks().forEach((t) => t.stop()) } catch {}
    localStreamRef.current = null
    if (remoteAudioRef.current) {
      try { remoteAudioRef.current.pause() } catch {}
      remoteAudioRef.current.srcObject = null
      remoteAudioRef.current = null
    }
    remoteStreamRef.current = null
    setRemoteStream(null)
    iceQueueRef.current = []
    clearInterval(callTimerRef.current)
    callIdRef.current = ''
    setCall(null)
    setIncoming(null)
    setCallSec(0)
  }

  function waitIce(pc, ms = 2500) {
    return new Promise((resolve) => {
      if (!pc || pc.iceGatheringState === 'complete') return resolve()
      let done = false
      const finish = () => { if (done) return; done = true; try { pc.removeEventListener('icegatheringstatechange', on) } catch {} ; resolve() }
      const on = () => { if (pc.iceGatheringState === 'complete') finish() }
      try { pc.addEventListener('icegatheringstatechange', on) } catch {}
      setTimeout(finish, ms)
    })
  }

  async function startCall(video = false, peerArg, nameArg) {
    await ensurePerms()
    const peer = peerArg || (active && isDm(active) ? active.peer : '')
    const name = nameArg || (active ? active.name : '')
    if (!peer) return
    if (call || incoming) return flash('Уже идёт звонок')
    const cid = randomId(6)
    callIdRef.current = cid
    let stream = null
    try {
      stream = await Promise.race([
        navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, sampleRate: 48000, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: video ? { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, facingMode: 'user' } : false
        }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('mic timeout')), 10000))
      ])
    } catch {
      flash('Нет доступа к микрофону — звонок только на приём')
    }
    try {
      await ensureIce()
      const pc = makePc(peer)
      pcRef.current = pc
      if (stream) {
        localStreamRef.current = stream
        stream.getTracks().forEach((t) => pc.addTrack(t, stream))
      } else {
        pc.addTransceiver('audio', { direction: 'recvonly' })
      }
      tuneSenders(pc)
      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)
      await waitIce(pc)
      await sendSignal(peer, { t: 'offer', sdp: pc.localDescription.sdp, video, cid })
      sendPush(db.sk, [peer], { title: video ? 'Видеозвонок' : 'Входящий звонок', body: db.name || 'Звонок', chatId: dmId(pub), tag: 'call' })
      setCall({ peer, name, state: 'outgoing', muted: false, video, facing: 'user' })
    } catch { callIdRef.current = ''; flash('Не удалось начать звонок') }
  }

  async function handleCallSignal(peer, sig, name, callId) {
    try {
      const cid = sig.cid || ''
      if (sig.t === 'offer') {
        if (cid && callWasEnded(cid)) return
        if (callRef.current && pcRef.current) {
          // A late offer from another call must never touch the active connection.
          if (cid && callIdRef.current && cid !== callIdRef.current) return
          try {
            await pcRef.current.setRemoteDescription({ type: 'offer', sdp: sig.sdp })
            const answer = await pcRef.current.createAnswer()
            await pcRef.current.setLocalDescription(answer)
            await waitIce(pcRef.current)
            await sendSignal(peer, { t: 'answer', sdp: pcRef.current.localDescription.sdp, cid })
            setCall((c) => (c ? { ...c, video: sig.video === true } : c))
          } catch {}
          return
        }
        if (incomingRef.current) return
        setIncoming({ peer, name: name || short(peer), sdp: sig.sdp, video: !!sig.video, cid: cid || callId || '', id: callId })
        return
      }
      if (sig.t === 'end' || sig.t === 'decline') {
        // Ignore an end that belongs to a previous call while a new one is running.
        const activeCid = callIdRef.current || ''
        const ringCid = incomingRef.current?.cid || ''
        if (cid && activeCid && cid !== activeCid) return
        if (cid && !activeCid && ringCid && cid !== ringCid) return
        markCallEnded(cid)
        flash(sig.t === 'decline' ? 'Звонок отклонён' : 'Звонок завершён')
        cleanupCall()
        return
      }
      if (cid && callWasEnded(cid)) return
      if (sig.t === 'answer') {
        if (!pcRef.current) return
        if (cid && callIdRef.current && cid !== callIdRef.current) return
        await pcRef.current.setRemoteDescription({ type: 'answer', sdp: sig.sdp })
        const queued = iceQueueRef.current
        iceQueueRef.current = []
        for (const c of queued) await pcRef.current.addIceCandidate(c).catch(() => {})
        setCall((c) => (c ? { ...c, state: 'active', startedAt: Date.now() } : c))
        sendSelfSignal({ t: 'active', cid })
        return
      }
      if (sig.t === 'ice') {
        if (cid && callIdRef.current && cid !== callIdRef.current) return
        const pc = pcRef.current
        if (pc && pc.remoteDescription) await pc.addIceCandidate(sig.c).catch(() => {})
        else iceQueueRef.current.push(sig.c)
      }
    } catch {}
  }
  callHandlerRef.current = handleCallSignal

  // Process an incoming call-signal event (used by the live subscription and the safety-net poll).
  function ingestCall(ev, p) {
    const age = Math.floor(Date.now() / 1000) - (ev.created_at || 0)
    if (age > 180 || age < -180) return
    const sig = p?.call || {}
    if (sig.t === 'offer' && age > 90) return
    if (sig.cid && callWasEnded(sig.cid)) return
    const key = (p && p.i) ? ('i' + p.i) : ev.id
    if (handledCallsRef.current.has(key)) return
    handledCallsRef.current.add(key)
    if (handledCallsRef.current.size > 300) handledCallsRef.current = new Set([...handledCallsRef.current].slice(-150))
    const known = dbRef.current.chats.some((c) => c.type === 'dm' && c.peer === ev.pubkey)
    if (!known) return
    callHandlerRef.current?.(ev.pubkey, sig, p.n, ev.id)
  }

  async function acceptCall() {
    await ensurePerms()
    const inc = incoming
    if (!inc) return
    callIdRef.current = inc.cid || randomId(6)
    let stream = null
    try {
      stream = await Promise.race([
        navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, sampleRate: 48000, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: inc.video ? { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, facingMode: 'user' } : false
        }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('mic timeout')), 10000))
      ])
    } catch {
      flash('Нет доступа к микрофону — звонок только на приём')
    }
    try {
      await ensureIce()
      const pc = makePc(inc.peer)
      pcRef.current = pc
      if (stream) {
        localStreamRef.current = stream
        stream.getTracks().forEach((t) => pc.addTrack(t, stream))
      } else {
        pc.addTransceiver('audio', { direction: 'recvonly' })
      }
      tuneSenders(pc)
      await pc.setRemoteDescription({ type: 'offer', sdp: inc.sdp })
      const queued = iceQueueRef.current
      iceQueueRef.current = []
      for (const c of queued) await pc.addIceCandidate(c).catch(() => {})
      const answer = await pc.createAnswer()
      await pc.setLocalDescription(answer)
      setIncoming(null)
      try { dismissedCallsRef.current.add(inc.id) } catch {}
      setCall({ peer: inc.peer, name: inc.name, state: 'active', muted: false, video: inc.video, facing: 'user', startedAt: Date.now() })
      sendSelfSignal({ t: 'active', cid: callIdRef.current })
      await waitIce(pc)
      await sendSignal(inc.peer, { t: 'answer', sdp: pc.localDescription.sdp })
    } catch {
      flash('Не удалось принять звонок')
      setIncoming(null)
    }
  }

  function declineCall() {
    const inc = incoming
    if (inc) {
      try { dismissedCallsRef.current.add(inc.id) } catch {}
      callIdRef.current = inc.cid || callIdRef.current
      markCallEnded(callIdRef.current)
      sendSignal(inc.peer, { t: 'decline', cid: callIdRef.current })
      sendSelfSignal({ t: 'end', cid: callIdRef.current })
    }
    cleanupCall()
  }

  function endCall() {
    sfx('end')
    if (call) {
      markCallEnded(callIdRef.current)
      sendSignal(call.peer, { t: 'end', cid: callIdRef.current })
      sendSelfSignal({ t: 'end', cid: callIdRef.current })
    }
    cleanupCall()
  }

  // Actions that come from the shade notification, possibly before the chat is
  // open. They must work with a chatId instead of the active chat.
  function acceptByChat(chatId) {
    const inc = incoming
    if (inc && (!chatId || dmId(inc.peer) === chatId)) { acceptCall(); return }
    if (chatId) {
      pendingAcceptRef.current = chatId
      openChat(chatId)
      setNetTick((t) => t + 1)
    }
  }

  function declineByChat(chatId) {
    const inc = incoming
    if (inc && (!chatId || dmId(inc.peer) === chatId)) { declineCall(); return }
    if (call && (!chatId || dmId(call.peer) === chatId)) { endCall(); return }
    const chat = chatId ? dbRef.current.chats.find((c) => c.id === chatId) : null
    if (chat && chat.peer) sendSignal(chat.peer, { t: 'decline', cid: callIdRef.current || '' })
    cleanupCall()
  }

  function markChatRead(chatId) {
    if (!chatId) return
    setDb((s) => ({ ...s, unread: { ...(s.unread || {}), [chatId]: 0 } }))
    try { if (Capacitor.isNativePlatform()) Notif.cancelMessage({ chatId }).catch(() => {}) } catch {}
    const chat = dbRef.current.chats.find((c) => c.id === chatId)
    if (!chat || !dbRef.current.sk) return
    const now = Date.now()
    const list = Object.values(dbRef.current.msgs)
      .filter((m) => m.chatId === chatId && !isControl(m))
      .sort((a, b) => (a.at || 0) - (b.at || 0))
    const last = list[list.length - 1]
    sendRaw({ n: dbRef.current.name || 'Без имени', u: dbRef.current.username || '', ts: now, i: randomId(6), rd: now, rdm: last ? last.id : '' }, chat)
  }

  async function sendToChat(chatId, text) {
    const t = String(text || '').trim()
    const chat = dbRef.current.chats.find((c) => c.id === chatId)
    if (!t || !chat || !dbRef.current.sk) return
    await sendRaw({
      n: dbRef.current.name || 'Без имени',
      u: dbRef.current.username || '',
      x: t,
      ts: Date.now(),
      i: randomId(6),
      ...(dbRef.current.avatar ? { av: dbRef.current.avatar } : {}),
      ...(chat.type !== 'dm' && chat.avatar ? { gav: chat.avatar } : {})
    }, chat)
    flash('Отправлено')
  }

  function toggleMute() {
    const stream = localStreamRef.current
    if (!stream) return
    const enabled = !stream.getAudioTracks().every((t) => t.enabled)
    stream.getAudioTracks().forEach((t) => { t.enabled = enabled })
    setCall((c) => (c ? { ...c, muted: !enabled } : c))
  }

  function beep() {
    sfx('recv')
    try { navigator.vibrate?.(25) } catch {}
  }

  async function forwardMsg(target) {
    const m = forwarding
    if (!m || !target) return
    await sendRaw({
      n: db.name || '',
      u: db.username || '',
      ts: Date.now(),
      i: randomId(6),
      x: m.x || '',
      ...(m.st ? { st: m.st } : {}),
      ...(m.a?.length ? { a: m.a } : {}),
      fwd: m.fwd || { n: m.n || '' }
    }, target)
    setForwarding(null)
    flash('Переслано в «' + target.name + '»')
  }

  async function openSaved() {
    let chat = db.chats.find((c) => c.type === 'saved')
    if (!chat) {
      let key = ''
      try {
        const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('messenger-saved:' + db.sk))
        key = b64u(hash)
      } catch { key = genGroupKey() }
      chat = { id: 'saved', key, name: 'Избранное', type: 'saved', ts: Date.now() }
      setDb((s) => ({ ...s, chats: [chat, ...s.chats] }))
    }
    setActiveId(chat.id)
    setView('chat')
    setModal(null)
  }

  async function toggleVideo() {
    const pc = pcRef.current
    if (!pc || !call) return
    try {
      if (!call.video) {
        await ensurePerms()
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } } })
        const track = stream.getVideoTracks()[0]
        pc.addTrack(track, stream)
        const ls = localStreamRef.current
        if (ls) ls.addTrack(track)
        tuneSenders(pc)
        const offer = await pc.createOffer()
        await pc.setLocalDescription(offer)
        await sendSignal(call.peer, { t: 'offer', sdp: offer.sdp, video: true })
        setCall((c) => (c ? { ...c, video: true } : c))
      } else {
        const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video')
        if (sender) {
          try { sender.track.stop() } catch {}
          try { pc.removeTrack(sender) } catch {}
        }
        const ls = localStreamRef.current
        if (ls) ls.getVideoTracks().forEach((t) => { try { t.stop() } catch {}; try { ls.removeTrack(t) } catch {} })
        const offer = await pc.createOffer()
        await pc.setLocalDescription(offer)
        await sendSignal(call.peer, { t: 'offer', sdp: offer.sdp, video: false })
        setCall((c) => (c ? { ...c, video: false } : c))
      }
    } catch { flash('Не удалось переключить камеру') }
  }

  async function flipCamera() {
    const pc = pcRef.current
    const sender = pc?.getSenders().find((s) => s.track && s.track.kind === 'video')
    if (!sender) return
    try {
      const next = call?.facing === 'environment' ? 'user' : 'environment'
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: next, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } })
      const track = stream.getVideoTracks()[0]
      await sender.replaceTrack(track)
      const ls = localStreamRef.current
      if (ls) {
        ls.getVideoTracks().forEach((t) => { t.stop(); ls.removeTrack(t) })
        ls.addTrack(track)
      }
      setCall((c) => (c ? { ...c, facing: next } : c))
    } catch { flash('Не удалось переключить камеру') }
  }

  const actionsRef = useRef({})
  actionsRef.current = {
    acceptCall: () => acceptCall(),
    endCall: () => endCall(),
    toggleVideo: () => toggleVideo(),
    toggleMute: () => toggleMute(),
    send: (t) => send(t, []),
    sendToChat: (chatId, t) => sendToChat(chatId, t),
    markRead: (chatId) => markChatRead(chatId),
    accept: (chatId) => acceptByChat(chatId),
    decline: (chatId) => declineByChat(chatId),
    openChat: (id) => openChat(id),
    voiceStart: () => startRec(),
    voiceStop: () => stopRec()
  }

  useEffect(() => {
    const onAction = (e) => {
      try {
        const raw = e && e.detail !== undefined ? e.detail : e && e.data
        const d = typeof raw === 'string' ? JSON.parse(raw) : (raw || {})
        const a = actionsRef.current
        if (d.action === 'accept_call') a.accept(d.chatId)
        else if (d.action === 'end_call') a.endCall()
        else if (d.action === 'decline_call') a.decline(d.chatId)
        else if (d.action === 'toggle_video') a.toggleVideo()
        else if (d.action === 'toggle_mute') a.toggleMute()
        else if (d.action === 'send' && d.text) {
          if (d.chatId) { a.sendToChat(d.chatId, d.text); a.markRead(d.chatId) }
          else a.send(d.text)
        }
        else if (d.action === 'mark_read' && d.chatId) a.markRead(d.chatId)
        else if (d.action === 'open_chat' && d.chatId) a.openChat(d.chatId)
        else if (d.action === 'voice_start') a.voiceStart()
        else if (d.action === 'voice_stop') a.voiceStop()
      } catch {}
    }
    window.addEventListener('msAction', onAction)
    return () => window.removeEventListener('msAction', onAction)
  }, [])

  // Tell the native side that the page mounted and whether it is on screen.
  // Without this the Firebase service would show a shade notification on top
  // of the in-app banner, and inline-reply actions would be lost.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    try { Notif.ready().catch(() => {}) } catch {}
    const sync = () => {
      try { Notif.setVisible({ visible: document.visibilityState === 'visible' }).catch(() => {}) } catch {}
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => document.removeEventListener('visibilitychange', sync)
  }, [])

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    try { Notif.setMuted({ ids: mutedIds ? mutedIds.split(',') : [], all: db.notify === false }).catch(() => {}) } catch {}
  }, [mutedIds, db.notify])

  // Accept an incoming call from the shade notification once its offer arrives.
  useEffect(() => {
    const want = pendingAcceptRef.current
    if (!want || !incoming) return
    if (dmId(incoming.peer) !== want) return
    pendingAcceptRef.current = ''
    const t = setTimeout(() => { try { acceptCall() } catch {} }, 350)
    return () => clearTimeout(t)
  }, [incoming])

  function flash(msg) { setToast(msg) }

  function publishDirectory(skBytes, uname, name, av) {
    try {
      const ev = finalizeEvent({
        kind: 1,
        created_at: Math.floor(Date.now() / 1000),
        tags: [['t', 'msuser:' + uname]],
        content: JSON.stringify({ u: uname, n: name, ...(av ? { av } : {}) })
      }, skBytes)
      publish(ev).catch(() => {})
    } catch {}
  }

  function findUser(q) {
    return new Promise((resolve) => {
      const u = String(q).replace(/^@/, '').trim().toLowerCase()
      if (!/^[a-z0-9_]{3,20}$/.test(u)) return resolve(null)
      const found = []
      let closed = false
      const sub = pool.subscribeMany(activeRelays(), { kinds: [1], '#t': ['msuser:' + u], limit: 20 }, {
        onevent: (e) => {
          try {
            const c = JSON.parse(e.content)
            if ((c.u || '').toLowerCase() === u) found.push({ ...c, pub: e.pubkey, at: e.created_at })
          } catch {}
        }
      })
      setTimeout(() => {
        if (closed) return
        closed = true
        sub.close()
        found.sort((a, b) => b.at - a.at)
        const best = found.find((x) => x.u)
        resolve(best ? { pub: best.pub, name: best.n || u, username: u, av: best.av } : null)
      }, 4500)
    })
  }

  async function doSearch() {
    const q = searchInput.trim()
    if (!q) return
    setSearching(true)
    setSearchResult(null)
    const r = await findUser(q)
    setSearching(false)
    setSearchResult(r || 'none')
  }

  async function saveProfile() {
    const n = nameInput.trim() || db.name
    const u = unameInput.trim().replace(/^@/, '').toLowerCase()
    if (n && n !== db.name) setDb((s) => ({ ...s, name: n }))
    if (!u) return flash('Имя сохранено')
    if (!/^[a-z0-9_]{3,20}$/.test(u)) return flash('Юзернейм: 3-20 символов, a-z, 0-9, _')
    if (u !== db.username) {
      setBusy('Проверка юзернейма…')
      const found = await findUser(u)
      setBusy('')
      if (found && found.pub !== pub) return flash('Юзернейм занят')
    }
    setDb((s) => ({ ...s, username: u }))
    publishDirectory(hexToBytes(db.sk), u, n || db.name, db.avatar)
    flash('Профиль сохранён')
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); flash('Скопировано') } catch { flash('Не удалось скопировать') }
  }

  function share(chat) {
    const link = inviteLink(chat)
    if (navigator.share) navigator.share({ title: 'Приглашение в чат', text: 'Заходи в чат: ' + link }).catch(() => {})
    else copy(link)
  }

  async function deriveAccountKey(password, saltB64) {
    const enc = new TextEncoder()
    const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey'])
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: b64uDec(saltB64), iterations: 600000, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']
    )
  }

  async function rememberAccountKey(key) {
    try {
      const raw = await crypto.subtle.exportKey('raw', key)
      localStorage.setItem('ms.acckey', b64u(new Uint8Array(raw)))
    } catch {}
  }

  async function accountKeyB64(key) {
    try {
      const raw = await crypto.subtle.exportKey('raw', key)
      return b64u(new Uint8Array(raw))
    } catch { return '' }
  }

  async function restoreAccountKey() {
    try {
      const s = localStorage.getItem('ms.acckey')
      if (!s) return null
      return await crypto.subtle.importKey('raw', b64uDec(s), 'AES-GCM', true, ['encrypt', 'decrypt'])
    } catch { return null }
  }

  async function deriveSyncKey(skHex) {
    const enc = new TextEncoder()
    const base = await crypto.subtle.digest('SHA-256', enc.encode('ms-sync-v1:' + skHex))
    return crypto.subtle.importKey('raw', base, 'AES-GCM', false, ['encrypt', 'decrypt'])
  }

  function rememberRecovery(login, code) {
    try { if (login && code) localStorage.setItem('ms.recovery.' + login, code) } catch {}
  }

  function storedRecovery(login) {
    try { return localStorage.getItem('ms.recovery.' + login) || '' } catch { return '' }
  }

  async function accountRegister() {
    const login = loginInput.trim().toLowerCase()
    const password = passInput
    const name = nameInput.trim()
    const uname = unameInput.trim().replace(/^@/, '').toLowerCase()
    if (!/^[a-z0-9_]{3,24}$/.test(login)) return flash('Логин: 3–24 символа, латиница/цифры/_')
    if (password.length < 8) return flash('Пароль — минимум 8 символов')
    if (!name) return flash('Введи имя')
    if (!/^[a-z0-9_]{3,20}$/.test(uname)) return flash('Юзернейм: 3–20 символов, a-z, 0-9, _')
    setBusy('Создаём аккаунт…')
    try {
      const found = await findUser(uname)
      if (found) { setBusy(''); return flash('Юзернейм занят') }
      const sk = bytesToHex(generateSecretKey())
      const pubHex = getPublicKey(hexToBytes(sk))
      const salt = b64u(crypto.getRandomValues(new Uint8Array(16)))
      const key = await deriveAccountKey(password, salt)
      const recCode = b64u(crypto.getRandomValues(new Uint8Array(32)))
      const accData = { sk, name, username: uname, avatar: null, chats: [], recovery: recCode, stories: [], storySeen: {} }
      const blob = await seal(key, accData)
      const rblob = await seal(await deriveRecoveryKey(recCode, login), accData)
      const target = WORKER + '/auth/register'
      const res = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: nip98Header(target, 'POST', sk) },
        body: JSON.stringify({ login, salt, blob, rblob, email: emailInput.trim(), otp: false, pub: pubHex, username: uname, recovery: recCode, k: await accountKeyB64(key) })
      })
      if (res.status === 409) { setBusy(''); setAccountMode('login'); return flash('Этот логин уже занят. Переключил на вход — введи пароль.') }
      if (!res.ok) throw new Error('register')
      accountKeyRef.current = key
      accountSaltRef.current = salt
      await rememberAccountKey(key)
      rememberRecovery(login, recCode)
      setDb((s) => ({ ...s, sk, name, username: uname, login, recovery: recCode, email: emailInput.trim().toLowerCase() }))
      publishDirectory(hexToBytes(sk), uname, name, null)
      setRecoveryCode(recCode)
      setBusy('')
      setModal('recovery')
      flash('Аккаунт создан')
    } catch {
      setBusy('')
      flash('Не удалось создать аккаунт')
    }
  }

  async function finishLogin(data, login) {
    const key = await deriveAccountKey(passInput, data.salt)
    let acc = null
    try { acc = await open(key, data.blob) } catch { acc = null }
    if (!acc || !acc.sk) return flash('Неверный пароль')
    if (data.sblob) {
      try {
        const fresh = await open(await deriveSyncKey(acc.sk), data.sblob)
        if (fresh && fresh.sk) acc = fresh
      } catch {}
    }
    accountKeyRef.current = key
    accountSaltRef.current = data.salt
    await rememberAccountKey(key)
    setAcctReady((x) => x + 1)
    const rec = acc.recovery || storedRecovery(login) || db.recovery || ''
    rememberRecovery(login, rec)
    setDb((s) => {
      const remoteStories = Array.isArray(acc.stories) ? acc.stories.filter((x) => x && x.id && x.pub) : []
      const have = new Set(remoteStories.map((x) => x.id))
      const stories = [...remoteStories, ...(s.stories || []).filter((x) => !have.has(x.id))].slice(0, 200)
      return {
        ...s,
        sk: acc.sk,
        name: acc.name || '',
        username: acc.username || '',
        avatar: acc.avatar || null,
        chats: acc.chats || [],
        login,
        recovery: rec,
        email: data.email || s.email || '',
        otp: data.otp === true,
        tg: data.tg === true,
        stories,
        storySeen: { ...(acc.storySeen || {}), ...(s.storySeen || {}) }
      }
    })
    flash('Вход выполнен')
  }

  async function accountLogin() {
    const login = loginInput.trim().toLowerCase()
    if (!/^[a-z0-9_]{3,24}$/.test(login)) return flash('Неверный логин')
    if (!passInput) return flash('Введи пароль')
    setBusy('Вход…')
    let res = null
    try {
      res = await fetch(WORKER + '/auth/get', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login, token: localStorage.getItem('ms.trust.' + login) || '' }) })
    } catch {
      setBusy('')
      return flash('Нет связи с сервером. Проверь интернет и нажми «Войти» ещё раз.')
    }
    if (res.status === 404) { setBusy(''); setAccountMode('register'); return flash('Аккаунт не найден. Заполни имя и @username и нажми «Создать аккаунт».') }
    if (res.status === 429) { setBusy(''); return flash('Слишком много попыток, подожди 10 минут') }
    if (!res.ok) { setBusy(''); return flash('Ошибка входа: сервер ответил ' + res.status + '. Попробуй ещё раз через минуту.') }
    let data = null
    try { data = await res.json() } catch { setBusy(''); return flash('Ошибка входа: сервер прислал непонятный ответ') }
    try {
      if (data.needOtp) {
        setOtpLogin(login)
        setOtpHint(data.hint)
        setOtpCode('')
        setBusy('')
        setModal('otp')
        await fetch(WORKER + '/auth/otp/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login }) }).catch(() => {})
        flash('Код отправлен на ' + data.hint)
        return
      }
      setBusy('')
      await finishLogin(data, login)
    } catch (e) {
      setBusy('')
      flash('Ошибка входа: не удалось открыть аккаунт' + (e && e.message ? ' (' + String(e.message).slice(0, 60) + ')' : ''))
    }
  }

  async function verifyOtp() {
    if (!/^\d{6}$/.test(otpCode.trim())) return flash('Код — 6 цифр')
    setBusy('Проверяем…')
    try {
      const res = await fetch(WORKER + '/auth/otp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ login: otpLogin, code: otpCode.trim() })
      })
      if (!res.ok) { setBusy(''); return flash('Неверный или просроченный код') }
      const data = await res.json()
      if (data.token) { try { localStorage.setItem('ms.trust.' + otpLogin, data.token) } catch {} }
      setModal(null)
      setBusy('')
      await finishLogin(data, otpLogin)
    } catch {
      setBusy('')
      flash('Ошибка проверки кода')
    }
  }

  async function resendOtp() {
    try {
      const res = await fetch(WORKER + '/auth/otp/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: otpLogin }) })
      flash(res.ok ? 'Код отправлен ещё раз' : 'Не удалось отправить')
    } catch {}
  }

  async function saveEmail() {
    if (!db.sk || !db.login) return flash('Сначала привяжи логин')
    const email = emailInput.trim().toLowerCase()
    try {
      const target = WORKER + '/auth/email'
      const res = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: nip98Header(target, 'POST', db.sk) },
        body: JSON.stringify({ login: db.login, email, otp: db.otp === true })
      })
      if (!res.ok) return flash('Не удалось сохранить почту')
      setDb((s) => ({ ...s, email }))
      setModal(null)
      flash(email ? 'Почта сохранена — при входе придёт код' : 'Почта удалена')
    } catch {
      flash('Ошибка')
    }
  }

  async function deriveRecoveryKey(code, login) {
    const enc = new TextEncoder()
    const base = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveKey'])
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: enc.encode('messenger-recovery:' + login), iterations: 200000, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
    )
  }

  async function requestResetCode() {
    const login = loginInput.trim().toLowerCase()
    if (!/^[a-z0-9_]{3,24}$/.test(login)) return flash('Введи логин')
    setBusy('Отправляю код…')
    try {
      const res = await fetch(WORKER + '/auth/reset/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login }) })
      setBusy('')
      if (res.status === 400) return flash('К аккаунту не привязан Telegram — восстановление по коду недоступно')
      if (res.status === 404) return flash('Аккаунт не найден')
      if (res.status === 429) return flash('Слишком часто — попробуй позже')
      if (!res.ok) return flash('Не удалось отправить код')
      setResetSent(true)
      flash('Код отправлен в Telegram')
    } catch { setBusy(''); flash('Ошибка сети') }
  }

  async function confirmResetCode() {
    const login = loginInput.trim().toLowerCase()
    const code = resetCode.trim()
    if (!/^\d{6}$/.test(code)) return flash('Код — 6 цифр')
    if (newPass.length < 8) return flash('Введи новый пароль (минимум 8 символов)')
    setBusy('Проверяю код…')
    try {
      const res = await fetch(WORKER + '/auth/reset/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login, code }) })
      if (!res.ok) { setBusy(''); return flash('Неверный или просроченный код') }
      const d = await res.json()
      if (d.key) return resetWithKey(d.key, d.blob, d.sblob)
      if (d.recovery) { setBusy(''); setResetSent(false); setResetCode(''); return recoverAccount(d.recovery) }
      // Last chance: the account key may still be cached on this device.
      const local = await restoreAccountKey()
      if (local && d.blob) {
        try {
          await open(local, d.blob)
          const raw = b64u(new Uint8Array(await crypto.subtle.exportKey('raw', local)))
          return resetWithKey(raw, d.blob, d.sblob)
        } catch {}
      }
      setBusy('')
      flash('Код верный, но сервер ещё не сохранил ключ аккаунта. Открой приложение на устройстве, где ты вошёл в этот аккаунт, — ключ загрузится автоматически, и сброс заработает.')
    } catch { setBusy(''); flash('Ошибка сети') }
  }

  async function resetWithKey(keyB64, blobStr, sblobStr) {
    const login = loginInput.trim().toLowerCase()
    if (newPass.length < 8) return flash('Введи новый пароль (минимум 8 символов)')
    setBusy('Восстанавливаем…')
    try {
      let key = null
      try { key = await crypto.subtle.importKey('raw', b64uDec(keyB64), 'AES-GCM', true, ['encrypt', 'decrypt']) } catch {}
      let acc = null
      if (key && blobStr) { try { acc = await open(key, blobStr) } catch {} }
      if (acc && acc.sk && sblobStr) {
        try { const fresh = await open(await deriveSyncKey(acc.sk), sblobStr); if (fresh && fresh.sk) acc = fresh } catch {}
      }
      if (!acc || !acc.sk) { setBusy(''); return flash('Не удалось открыть аккаунт — ключ не найден') }
      const salt = b64u(crypto.getRandomValues(new Uint8Array(16)))
      const newKey = await deriveAccountKey(newPass, salt)
      const newCode = b64u(crypto.getRandomValues(new Uint8Array(32)))
      const accData = { ...acc, recovery: newCode }
      const blob = await seal(newKey, accData)
      const rblob = await seal(await deriveRecoveryKey(newCode, login), accData)
      const target = WORKER + '/auth/put'
      const res = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: nip98Header(target, 'POST', acc.sk) },
        body: JSON.stringify({ login, salt, blob, rblob, recovery: newCode, k: await accountKeyB64(newKey) })
      })
      if (!res.ok) { setBusy(''); return flash('Не удалось сохранить новый пароль') }
      let flags = {}
      try { flags = await res.json() } catch {}
      accountKeyRef.current = newKey
      accountSaltRef.current = salt
      await rememberAccountKey(newKey)
      rememberRecovery(login, newCode)
      setDb((s) => ({ ...s, sk: acc.sk, name: acc.name || '', username: acc.username || '', avatar: acc.avatar || null, chats: acc.chats || [], login, recovery: newCode, otp: flags.otp === true, tg: flags.tg === true, email: flags.email || s.email || '' }))
      setNewPass('')
      setResetSent(false)
      setResetCode('')
      setBusy('')
      flash('Пароль изменён — переписка сохранена')
    } catch { setBusy(''); flash('Ошибка сети') }
  }

  async function recoverAccount(codeArg) {
    const login = loginInput.trim().toLowerCase()
    const code = (typeof codeArg === 'string' && codeArg ? codeArg : recCodeInput).trim()
    if (!/^[a-z0-9_]{3,24}$/.test(login)) return flash('Введи логин')
    if (code.length < 20) return flash('Введи код восстановления')
    if (newPass.length < 8) return flash('Новый пароль — минимум 8 символов')
    setBusy('Восстанавливаем…')
    try {
      const g = await fetch(WORKER + '/auth/recover', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login }) })
      if (!g.ok) { setBusy(''); return flash('Аккаунт не найден') }
      const data = await g.json()
      if (!data.rblob) { setBusy(''); return flash('У аккаунта нет кода восстановления') }
      const recKey = await deriveRecoveryKey(code, login)
      let acc = null
      try { acc = await open(recKey, data.rblob) } catch { acc = null }
      if (!acc || !acc.sk) { setBusy(''); return flash('Неверный код восстановления') }
      const salt = b64u(crypto.getRandomValues(new Uint8Array(16)))
      const key = await deriveAccountKey(newPass, salt)
      const newCode = b64u(crypto.getRandomValues(new Uint8Array(32)))
      const accData = { ...acc, recovery: newCode }
      const blob = await seal(key, accData)
      const rblob = await seal(await deriveRecoveryKey(newCode, login), accData)
      const target = WORKER + '/auth/put'
      const res = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: nip98Header(target, 'POST', acc.sk) },
        body: JSON.stringify({ login, salt, blob, rblob, recovery: newCode, k: await accountKeyB64(key) })
      })
      if (!res.ok) throw new Error('put')
      let flags = {}
      try { flags = await res.json() } catch {}
      accountKeyRef.current = key
      accountSaltRef.current = salt
      await rememberAccountKey(key)
      rememberRecovery(login, newCode)
      setDb((s) => ({ ...s, sk: acc.sk, name: acc.name || '', username: acc.username || '', avatar: acc.avatar || null, chats: acc.chats || [], login, recovery: newCode, otp: flags.otp === true, tg: flags.tg === true, email: flags.email || s.email || '' }))
      setRecoveryCode(newCode)
      setRecCodeInput('')
      setNewPass('')
      setBusy('')
      setModal('recovery')
      flash('Пароль восстановлен')
    } catch {
      setBusy('')
      flash('Не удалось восстановить пароль')
    }
  }

  async function linkTelegram() {
    if (!db.login) return flash('Сначала привяжи логин и пароль')
    try {
      const target = WORKER + '/tg/link/start'
      const res = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: nip98Header(target, 'POST', db.sk) },
        body: JSON.stringify({ login: db.login })
      })
      if (!res.ok) return flash('Telegram-бот ещё не настроен')
      const data = await res.json()
      setTgUrl(data.url)
      setModal('tg')
    } catch { flash('Ошибка') }
  }

  async function checkTelegram() {
    try {
      const target = WORKER + '/tg/link/check'
      const res = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: nip98Header(target, 'POST', db.sk) },
        body: JSON.stringify({ login: db.login })
      })
      const data = await res.json()
      if (data.ok) {
        setDb((s) => ({ ...s, tg: true }))
        setModal(null)
        flash('Telegram привязан')
      } else {
        flash('Пока не вижу. Нажми Start в боте и проверь снова.')
      }
    } catch { flash('Ошибка проверки') }
  }

  async function unlinkTelegram() {
    try {
      const target = WORKER + '/tg/unlink'
      await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: nip98Header(target, 'POST', db.sk) },
        body: JSON.stringify({ login: db.login })
      })
      setDb((s) => ({ ...s, tg: false }))
      flash('Telegram отвязан')
    } catch { flash('Ошибка') }
  }

  async function toggleOtp() {
    if (!db.login) return flash('Сначала привяжи логин')
    if (!db.email && !db.tg) return flash('Сначала добавь почту или привяжи Telegram')
    const next = !db.otp
    try {
      const target = WORKER + '/auth/email'
      const res = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: nip98Header(target, 'POST', db.sk) },
        body: JSON.stringify({ login: db.login, email: db.email, otp: next })
      })
      if (!res.ok) return flash('Не удалось изменить')
      setDb((s) => ({ ...s, otp: next }))
      flash(next ? 'Код при входе включён' : 'Код при входе отключён')
    } catch { flash('Ошибка') }
  }

  async function testPush(kind) {
    try {
      const target = WORKER + '/push/test'
      const res = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: nip98Header(target, 'POST', db.sk) },
        body: JSON.stringify({ kind: kind === 'call' ? 'call' : 'message' })
      })
      const d = await res.json()
      const richText = d.rich
        ? 'включены'
        : (d.richOff ? 'отключены на сервере (fcmoff)' : 'ещё не включены — нужна свежая сборка и один запуск')
      setDiag([
        'Веб-подписок: ' + (d.web || 0) + (d.webStatus?.length ? ' (' + d.webStatus.join(',') + ')' : ''),
        'Android (FCM): ' + (d.fcm || 0),
        'Расширенные уведомления: ' + richText,
        'FCM-ответ: ' + ((d.fcmStatus || []).join(' | ').slice(0, 120) || '—'),
        'Токен на этом устройстве: ' + (localStorage.getItem('ms.fcmToken') ? 'есть' : 'нет'),
        'Разрешение (веб): ' + (typeof Notification !== 'undefined' ? Notification.permission : 'нет')
      ])
      setModal('diag')
    } catch { flash('Ошибка проверки пушей') }
  }

  async function loadSessions(notify = false) {
    if (!dbRef.current.sk) return
    setSessionsBusy(true)
    try {
      const target = WORKER + '/sessions/list'
      const res = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: nip98Header(target, 'POST', dbRef.current.sk) },
        body: '{}'
      })
      if (!res.ok) throw new Error('http ' + res.status)
      const d = await res.json()
      setSessions(Array.isArray(d.items) ? d.items : [])
      if (notify) flash('Сеансы обновлены')
    } catch {
      if (notify) flash('Не удалось загрузить сеансы — проверь связь')
    }
    setSessionsBusy(false)
  }

  async function testEmail() {
    if (!db.email && !db.tg) return flash('Сначала добавь почту или привяжи Telegram')
    if (!db.login) return flash('Сначала привяжи логин')
    try {
      const res = await fetch(WORKER + '/auth/otp/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: db.login }) })
      flash(res.ok ? (db.tg ? 'Код отправлен в Telegram' : 'Код отправлен на ' + db.email) : 'Не удалось отправить')
    } catch { flash('Ошибка отправки') }
  }

  async function bindAccount() {
    if (!db.sk) return
    const login = loginInput.trim().toLowerCase()
    if (!/^[a-z0-9_]{3,24}$/.test(login)) return flash('Логин: 3–24 символа, латиница/цифры/_')
    if (passInput.length < 8) return flash('Пароль — минимум 8 символов')
    setBusy('Привязываем…')
    try {
      const salt = b64u(crypto.getRandomValues(new Uint8Array(16)))
      const key = await deriveAccountKey(passInput, salt)
      const accData = { sk: db.sk, name: db.name, username: db.username, avatar: db.avatar, chats: db.chats, recovery: recCode }
      const blob = await seal(key, accData)
      const rblob = await seal(await deriveRecoveryKey(recCode, login), accData)
      const target = WORKER + '/auth/register'
      const res = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: nip98Header(target, 'POST', db.sk) },
        body: JSON.stringify({ login, salt, blob, rblob, email: emailInput.trim(), otp: false, pub, recovery: recCode, k: await accountKeyB64(key) })
      })
      if (res.status === 409) { setBusy(''); return flash('Этот логин уже занят') }
      if (!res.ok) throw new Error('bind')
      accountKeyRef.current = key
      accountSaltRef.current = salt
      await rememberAccountKey(key)
      rememberRecovery(login, recCode)
      setDb((s) => ({ ...s, login, recovery: recCode, email: emailInput.trim().toLowerCase() }))
      setRecoveryCode(recCode)
      setBusy('')
      setModal('recovery')
      flash('Логин привязан')
    } catch {
      flash('Не удалось привязать логин')
    }
    setBusy('')
  }

  async function changePassword() {
    if (!db.sk || !db.login) { setModal(null); return flash('Доступно только для входа по логину') }
    if (newPass.length < 8) return flash('Пароль — минимум 8 символов')
    setBusy('Меняем пароль…')
    try {
      const salt = b64u(crypto.getRandomValues(new Uint8Array(16)))
      const key = await deriveAccountKey(newPass, salt)
      const blob = await seal(key, { sk: db.sk, name: db.name, username: db.username, avatar: db.avatar, chats: db.chats, recovery: db.recovery || '' })
      const target = WORKER + '/auth/put'
      const res = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: nip98Header(target, 'POST', db.sk) },
        body: JSON.stringify({ login: db.login, salt, blob, k: await accountKeyB64(key) })
      })
      if (!res.ok) throw new Error('put')
      accountKeyRef.current = key
      accountSaltRef.current = salt
      await rememberAccountKey(key)
      setNewPass('')
      setModal(null)
      flash('Пароль изменён')
    } catch {
      flash('Не удалось изменить пароль')
    }
    setBusy('')
  }

  async function makeRecovery() {
    if (!db.sk || !db.login) return flash('Доступно только для входа по логину')
    setBusy('Создаём код…')
    try {
      const code = b64u(crypto.getRandomValues(new Uint8Array(32)))
      const data = { sk: db.sk, name: db.name, username: db.username, avatar: db.avatar, chats: db.chats, recovery: code }
      const rblob = await seal(await deriveRecoveryKey(code, db.login), data)
      const target = WORKER + '/auth/put'
      const res = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: nip98Header(target, 'POST', db.sk) },
        body: JSON.stringify({ login: db.login, rblob })
      })
      if (!res.ok) throw new Error('put')
      rememberRecovery(db.login, code)
      setDb((s) => ({ ...s, recovery: code }))
      setRecoveryCode(code)
      setModal('recovery')
      flash('Код восстановления создан')
    } catch {
      flash('Не удалось создать код')
    }
    setBusy('')
  }

  async function createAccount() {
    const name = nameInput.trim()
    const uname = unameInput.trim().replace(/^@/, '').toLowerCase()
    if (!name) return flash('Введи имя')
    if (!/^[a-z0-9_]{3,20}$/.test(uname)) return flash('Юзернейм: 3–20 символов, a-z, 0–9, _')
    setBusy('Проверка юзернейма…')
    const found = await findUser(uname)
    setBusy('')
    if (found) return flash('Этот юзернейм уже занят')
    const sk = generateSecretKey()
    setDb((s) => ({ ...s, sk: bytesToHex(sk), name, username: uname }))
    publishDirectory(sk, uname, name)
    flash('Аккаунт создан')
  }

  function loginWithKey() {
    try {
      const d = nip19.decode(nsecInput.trim())
      if (d.type !== 'nsec') throw new Error('bad')
      setDb((s) => ({ ...s, sk: bytesToHex(d.data), name: s.name || 'Пользователь' }))
      flash('Вход выполнен')
    } catch { flash('Неверный ключ') }
  }

  function createChat() {
    const name = chatName.trim() || 'Новый чат'
    const chat = { id: randomId(8), key: genGroupKey(), name, type: 'group', ts: Date.now() }
    setDb((s) => ({ ...s, chats: [chat, ...s.chats] }))
    setActiveId(chat.id)
    setView('chat')
    setChatName('')
    setModal('chat')
  }

  function createChannel() {
    const name = chatName.trim() || 'Новый канал'
    const chat = { id: randomId(8), key: genGroupKey(), name, type: 'channel', owner: pub, ts: Date.now() }
    setDb((s) => ({ ...s, chats: [chat, ...s.chats] }))
    setActiveId(chat.id)
    setView('chat')
    setChatName('')
    setModal('chat')
  }

  function joinByLink() {
    const p = parseInvite(joinInput.trim())
    if (!p) return flash('Ссылка не распознана')
    const chat = { id: p.id, key: p.key, name: p.name || 'Чат', type: 'group', ts: Date.now() }
    setDb((s) => (s.chats.some((c) => c.id === chat.id) ? s : { ...s, chats: [chat, ...s.chats] }))
    setActiveId(chat.id)
    setView('chat')
    setModal(null)
    setJoinInput('')
    flash('Чат добавлен')
  }

  function startDm(peer, name, av) {
    if (!peer || peer === pub) return flash('Это ты')
    const chatId = dmId(peer)
    setDb((s) => {
      const avatars = av ? { ...(s.avatars || {}), [peer]: av } : (s.avatars || {})
      if (s.chats.some((c) => c.id === chatId)) {
        const chats = s.chats.map((c) => (c.id === chatId
          ? { ...c, avatar: c.avatar || av || null, name: c.name || name || short(peer) }
          : c))
        return { ...s, avatars, chats }
      }
      const chat = { id: chatId, type: 'dm', peer, name: name || short(peer), avatar: av || null, ts: Date.now() }
      return { ...s, avatars, chats: [chat, ...s.chats] }
    })
    setActiveId(chatId)
    setView('chat')
    setModal(null)
  }

  function openChat(id) {
    if (!id) return
    try { if (Capacitor.isNativePlatform()) Notif.cancelMessage({ chatId: id }).catch(() => {}) } catch {}
    if (!dbRef.current.chats.some((c) => c.id === id)) { pendingOpenRef.current = id; setView('list'); setModal(null); return }
    sfx('open')
    setActiveId(id)
    setView('chat')
    setDraft(((dbRef.current.drafts || {})[id] || {}).t || '')
    setPending([])
    setReplyTo(null)
    setEditing(null)
    setAtBottom(true)
    setDb((s) => ({ ...s, unread: { ...(s.unread || {}), [id]: 0 } }))
  }

  // If a chat was requested (e.g. from a notification) before data loaded — open it once ready.
  useEffect(() => {
    const id = pendingOpenRef.current
    if (!id) return
    if (db.chats.some((c) => c.id === id)) { pendingOpenRef.current = null; openChat(id) }
    else if (db.sk && db.chats.length) { pendingOpenRef.current = null }
  }, [db.sk, chatsKey])

  // Never leave the chat view empty (e.g. chat was deleted) — fall back to the list.
  useEffect(() => {
    if (view === 'chat' && !active && db.sk) setView('list')
  }, [view, active, db.sk])

  function inviteLink(chat) {
    const n = chat.name ? '.' + encodeURIComponent(chat.name) : ''
    return `${location.origin}${location.pathname}#j=${chat.id}.${chat.key}${n}`
  }

  function pushPreview(payload) {
    if (payload.st) return 'стикер'
    if (payload.x) return payload.x
    const kind = payload.a?.[0]?.kind
    if (kind === 'photo') return 'фото'
    if (kind === 'video') return 'видео'
    if (kind === 'voice') return 'голосовое'
    if (kind === 'videonote') return 'видеокружок'
    if (kind === 'sticker') return 'стикер'
    if (kind === 'file') return 'файл'
    return payload.a?.length ? 'вложение' : ''
  }

  async function sendRaw(payload, chatArg, replaceId) {
    const chat = chatArg || active
    if (!chat || !db.sk) return
    const sk = hexToBytes(db.sk)
    let ev
    const serialized = { ...payload }
    let tags
    if (isDm(chat)) {
      const content = await nip04Encrypt(db.sk, chat.peer, JSON.stringify(serialized))
      tags = [['p', chat.peer]]
      if (payload.ty) tags.push(['expiration', String(Math.floor(Date.now() / 1000) + 20)])
      ev = finalizeEvent({ kind: 4, created_at: Math.floor(Date.now() / 1000), tags, content }, sk)
    } else {
      const key = await importKey(chat.key)
      const content = await seal(key, { ...serialized, g: chat.id })
      tags = [['t', chat.id]]
      if (payload.ty) tags.push(['expiration', String(Math.floor(Date.now() / 1000) + 20)])
      ev = finalizeEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000), tags, content }, sk)
    }
    const ephemeral = !!(payload.ty || payload.rd || payload.gav || (payload.av && !payload.x && !payload.a))
    const skipStore = !!(payload.chess || payload.ttt || payload.words)
    const isMessage = !!(payload.x || payload.a?.length || payload.st)
    if (replaceId) noAnimRef.current.add(ev.id)
    if (!ephemeral && !skipStore) setDb((s) => {
      const msgs = { ...s.msgs }
      if (replaceId) delete msgs[replaceId]
      msgs[ev.id] = { ...payload, id: ev.id, pub, chatId: chat.id, at: Date.now(), sent: false }
      return { ...s, msgs }
    })
    // Game moves are hidden from the message list, but they must survive an app
    // kill. Put them in the retry outbox before the first network attempt: a
    // single lost move used to freeze the game for both players.
    if (!ephemeral && skipStore) setDb((s) => (
      (s.outbox || []).some((e) => e.id === ev.id) ? s : { ...s, outbox: [...(s.outbox || []), ev] }
    ))

    const markSent = () => setDb((s) => {
      const outbox = (s.outbox || []).filter((e) => e.id !== ev.id)
      if (!s.msgs[ev.id]) return outbox.length === (s.outbox || []).length ? s : { ...s, outbox }
      return { ...s, msgs: { ...s.msgs, [ev.id]: { ...s.msgs[ev.id], sent: true, failed: false } }, outbox }
    })
    const markUnsent = () => setDb((s) => ({
      ...s,
      outbox: (s.outbox || []).some((e) => e.id === ev.id) ? s.outbox : [...(s.outbox || []), ev],
      msgs: s.msgs[ev.id] ? { ...s.msgs, [ev.id]: { ...s.msgs[ev.id], sent: false, failed: true } } : s.msgs
    }))

    // Typing/read/presence/call signals are fire-and-forget and must stay instant.
    if (ephemeral) {
      publishFirst(ev).catch(() => {})
      return
    }

    if (isMessage) sfx('send')

    // Push immediately: it must not wait for the slowest public relay.
    if (isMessage && chat.type !== 'saved') {
      const body = pushPreview(payload).slice(0, 120)
      if (isDm(chat)) {
        // The peer's chat id is 'dm:' + our pubkey (their perspective).
        sendPush(db.sk, [chat.peer], { title: db.name || 'Сообщение', body, chatId: dmId(pub), tag: dmId(pub) })
        // Our other devices use our own chat id.
        sendPush(db.sk, [pub], { title: db.name || 'Сообщение', body, chatId: chat.id, tag: chat.id })
      } else {
        const recips = groupRecipients(chat.id)
        if (recips.length) sendPush(db.sk, recips, { title: db.name || 'Сообщение', body, chatId: chat.id, tag: chat.id })
      }
    }

    // Two independent delivery channels in parallel: the worker queue (reliable,
    // works from Russia without VPN) and the public relays (fast when available).
    const queued = queueEventForChat(ev, chat)
    const relayed = publishFirst(ev)
    queued.then((ok) => { if (ok) markSent() }).catch(() => {})
    relayed.then((ok) => { if (ok > 0) markSent() }).catch(() => {})
    Promise.all([queued, relayed]).then(([q, r]) => {
      if (!q && !(r > 0)) markUnsent()
    }).catch(() => markUnsent())
  }

  async function send(textArg, attachments) {
    const text = (textArg ?? draft).trim()
    if ((!text && !attachments?.length) || !active || !db.sk) return
    if (text) {
      const eff = dbRef.current.sendEffect || 'auto'
      if (eff === 'auto') triggerFx(text)
      else if (eff !== 'none') setFx({ t: eff, k: Date.now() })
    }
    setDraft('')
    navigator.vibrate?.(8)
    const reply = replyTo ? { id: replyTo.id, n: replyTo.n || '', x: (replyTo.x || (replyTo.st ? 'стикер' : replyTo.a?.length ? 'вложение' : '')).slice(0, 120), k: replyTo.a?.[0]?.kind || '' } : null
    setReplyTo(null)
    clearDraft(active.id)
    await sendRaw({
      n: db.name || 'Без имени',
      u: db.username || '',
      x: text,
      ts: Date.now(),
      i: randomId(6),
      ...(db.avatar ? { av: db.avatar } : {}),
      ...(active && active.type !== 'dm' && active.avatar ? { gav: active.avatar } : {}),
      ...(reply ? { r: reply } : {}),
      ...(attachments?.length ? { a: attachments } : {})
    })
  }

  function sendTyping() {
    if (!active || !db.sk) return
    const now = Date.now()
    if (now - typingSentRef.current < 4000) return
    typingSentRef.current = now
    sendRaw({ n: db.name || 'Без имени', u: db.username || '', ts: now, i: randomId(6), ty: 1 })
  }

  function sendRead() {
    if (!active || !db.sk) return
    const now = Date.now()
    if (now - readSentRef.current < 5000) {
      // throttled — schedule a follow-up so the read receipt is not lost
      clearTimeout(readTimerRef.current)
      readTimerRef.current = setTimeout(() => sendRead(), 5100 - (now - readSentRef.current))
      return
    }
    readSentRef.current = now
    const list = Object.values(dbRef.current.msgs).filter((m) => m.chatId === active.id && !isControl(m)).sort((a, b) => (a.at || 0) - (b.at || 0))
    const last = list[list.length - 1]
    sendRaw({ n: db.name || 'Без имени', u: db.username || '', ts: now, i: randomId(6), rd: now, rdm: last ? last.id : '' })
  }

  async function onPickAvatar(e) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setBusy('Загрузка аватара…')
    try {
      const { blob } = await compressImage(f, 320, 0.8)
      const up = await uploadEncrypted(blob, db.sk)
      storeBlob(up.path, blob)
      setDb((s) => ({ ...s, avatar: up, avatars: { ...(s.avatars || {}), [pub]: up } }))
      publishDirectory(hexToBytes(db.sk), db.username, db.name, up)
      for (const c of dbRef.current.chats) {
        sendRaw({ n: db.name || '', u: db.username || '', ts: Date.now(), i: randomId(6), av: up }, c).catch(() => {})
      }
      flash('Аватар обновлён')
    } catch {
      flash('Не удалось загрузить аватар')
    }
    setBusy('')
  }

  async function react(msg, emoji) {
    if (!msg || !active) return
    sfx('react')
    await sendRaw({ n: db.name || 'Без имени', u: db.username || '', ts: Date.now(), i: randomId(6), re: msg.id, e: emoji || '' })
  }

  // ---- Stories (24h) -------------------------------------------------------
  // Stories are delivered to existing DM contacts as encrypted kind-4 events.
  // No chat message is created: the receiver recognises the "story" payload and
  // files it in db.stories, while the author keeps it locally too.
  function storyPeers() {
    return [...new Set((dbRef.current.chats || [])
      .filter((c) => isDm(c) && c.peer && c.peer !== pub)
      .map((c) => c.peer))]
  }

  async function sendStorySignal(peer, obj) {
    const sk = dbRef.current.sk
    if (!sk || !peer || !obj) return
    try {
      // `pr` is a compatibility marker: clients older than 1.0.261 treat the
      // envelope as a presence ping and ignore it, so story signals never turn
      // into empty chat bubbles for them.
      const content = await nip04Encrypt(sk, peer, JSON.stringify({ ...obj, pr: 1 }))
      const ev = finalizeEvent({ kind: 4, created_at: Math.floor(Date.now() / 1000), tags: [['p', peer]], content }, hexToBytes(sk))
      queueEvent(peer, ev).catch(() => {})
      publishFirst(ev).catch(() => {})
    } catch {}
  }

  function ingestStory(author, s, fallbackAt) {
    if (!s || !s.id || !author) return
    const at = Number(s.at) || Number(fallbackAt) || Date.now()
    if (Date.now() - at > STORY_TTL) return
    const media = s.m && s.m.path && s.m.k
      ? { path: String(s.m.path), k: String(s.m.k), mime: String(s.m.mime || ''), size: Number(s.m.size) || 0, kind: s.m.kind === 'video' ? 'video' : 'photo' }
      : null
    const item = {
      id: String(s.id).slice(0, 48),
      pub: author,
      at,
      n: String(s.n || '').slice(0, 40),
      u: String(s.u || '').slice(0, 20),
      av: s.av || null,
      x: String(s.x || '').slice(0, 500),
      bg: Math.max(0, Math.min(STORY_BGS.length - 1, Number(s.bg) || 0)),
      ...(media ? { m: media } : {})
    }
    setDb((prev) => {
      if ((prev.stories || []).some((x) => x.id === item.id)) return prev
      return { ...prev, stories: [item, ...(prev.stories || [])].slice(0, 200) }
    })
  }

  function storyViewedBy(id, viewer) {
    if (!id || !viewer) return
    setDb((s) => {
      let hit = false
      const stories = (s.stories || []).map((x) => {
        if (x.id !== id || (x.views || []).includes(viewer)) return x
        hit = true
        return { ...x, views: [...(x.views || []), viewer] }
      })
      return hit ? { ...s, stories } : s
    })
  }

  function markStorySeen(story) {
    if (!story || !story.id) return
    setDb((s) => (s.storySeen || {})[story.id]
      ? s
      : { ...s, storySeen: { ...(s.storySeen || {}), [story.id]: Date.now() } })
    if (story.pub && story.pub !== pub && !storySeenSentRef.current.has(story.id)) {
      storySeenSentRef.current.add(story.id)
      sendStorySignal(story.pub, { storySeen: story.id })
    }
  }

  function deleteStory(story) {
    if (!story || story.pub !== pub) return
    setDb((s) => ({ ...s, stories: (s.stories || []).filter((x) => x.id !== story.id) }))
    for (const peer of storyPeers()) sendStorySignal(peer, { storyDel: story.id })
    setStoryView(null)
    flash('История удалена')
  }

  function replyToStory(story, text) {
    if (!story || !text || !text.trim()) return
    const peer = story.pub
    if (!peer) return
    let chat = dbRef.current.chats.find((c) => isDm(c) && c.peer === peer)
    if (!chat) {
      chat = { id: dmId(peer), type: 'dm', peer, name: story.n || short(peer), auto: true, ts: Date.now() }
      setDb((s) => (s.chats.some((c) => c.id === chat.id) ? s : { ...s, chats: [chat, ...s.chats] }))
    }
    const payload = {
      n: dbRef.current.name || 'Без имени',
      u: dbRef.current.username || '',
      x: text.trim().slice(0, 1000),
      ts: Date.now(),
      i: randomId(6),
      // A story reply must stay visibly a reply to that story in both clients,
      // not look like a random chat message.
      sr: {
        id: story.id,
        pub: story.pub,
        at: story.at || Date.now(),
        n: story.n || '',
        x: (story.x || '').slice(0, 140),
        k: story.m ? (story.m.kind === 'video' ? 'video' : 'photo') : '',
        bg: story.bg || 0
      },
      ...(dbRef.current.avatar ? { av: dbRef.current.avatar } : {}),
      ...(story.m ? { a: [{ ...story.m, kind: story.m.kind === 'video' ? 'video' : 'photo' }] } : {})
    }
    sendRaw(payload, chat).catch(() => {})
    flash('Ответ на историю отправлен')
  }

  // Story replies carry the original story id. Open it when it is still around;
  // honestly say so when it has expired or was deleted.
  function openStoryRef(sr) {
    if (!sr || !sr.id) return
    const found = (dbRef.current.stories || []).find((s) => s && s.id === sr.id && (!sr.pub || s.pub === sr.pub))
    if (!found) { flash('Эта история уже недоступна'); return }
    setStoryView({ pub: found.pub, id: found.id })
  }

  function openStoryCompose() {
    setStoryCompose({ file: null, url: '', kind: 'text', text: '', bg: 0 })
  }

  function onPickStory(e) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    if (!/^(image|video)\//.test(f.type)) { flash('Выбери фото или видео'); return }
    if (f.size > 60 * 1024 * 1024) { flash('Файл больше 60 МБ'); return }
    setStoryCompose((s) => {
      if (s?.url) { try { URL.revokeObjectURL(s.url) } catch {} }
      return { file: f, url: URL.createObjectURL(f), kind: f.type.startsWith('video/') ? 'video' : 'photo', text: s?.text || '', bg: s?.bg || 0 }
    })
  }

  async function publishStory() {
    const st = storyCompose
    if (!st || storyBusy) return
    if (!st.file && !st.text.trim()) { flash('Добавь фото или текст'); return }
    setStoryBusy(true)
    try {
      let media = null
      if (st.file) {
        let blob = st.file
        if (st.kind === 'photo') blob = (await compressImage(st.file, 1080, 0.82)).blob
        const up = await uploadEncrypted(blob, db.sk)
        storeBlob(up.path, blob)
        media = { ...up, mime: blob.type || st.file.type, size: blob.size || st.file.size, kind: st.kind === 'video' ? 'video' : 'photo' }
      }
      const story = {
        id: randomId(10),
        pub,
        n: db.name || 'Я',
        u: db.username || '',
        av: db.avatar || null,
        at: Date.now(),
        x: st.text.trim().slice(0, 500),
        bg: st.bg || 0,
        views: [],
        ...(media ? { m: media } : {})
      }
      setDb((s) => ({
        ...s,
        stories: [story, ...(s.stories || [])].slice(0, 200),
        storySeen: { ...(s.storySeen || {}), [story.id]: Date.now() }
      }))
      const peers = storyPeers()
      for (const peer of peers) sendStorySignal(peer, { story }).catch(() => {})
      try { URL.revokeObjectURL(st.url) } catch {}
      setStoryCompose(null)
      setStoryView({ pub, id: story.id })
      flash(peers.length ? `История опубликована · контактов: ${peers.length}` : 'История опубликована')
    } catch {
      flash('Не удалось опубликовать историю')
    }
    setStoryBusy(false)
  }

  // Handles an incoming DM (kind 4) event — used by the live subscription and the safety-net poll.
  async function handleDmEvent(ev) {
    if (dbRef.current.msgs[ev.id]) return
    const sk = dbRef.current.sk
    if (!sk) return
    try {
      const p = JSON.parse(await nip04Decrypt(sk, ev.pubkey, ev.content))
      if (ev.pubkey === pub && !p.call) return
      if (ev.pubkey !== pub && (dbRef.current.blocked || []).includes(ev.pubkey)) return
      if (p.story) { ingestStory(ev.pubkey, p.story, ev.created_at * 1000); return }
      if (p.storySeen) { storyViewedBy(p.storySeen, ev.pubkey); return }
      if (p.storyDel) {
        setDb((s) => ({ ...s, stories: (s.stories || []).filter((x) => x.id !== p.storyDel) }))
        return
      }
      const q = (Date.now() / 1000 - (ev.created_at || 0)) > 180
      if (p.chess) { ingestChess(ev.pubkey, p.chess, p.n, ev.id, q); return }
      if (p.ttt) { ingestTtt(ev.pubkey, p.ttt, p.n, ev.id, q); return }
      if (p.words) { ingestWords(ev.pubkey, p.words, p.n, ev.id, q); return }
      if (p.inv && p.inv.id && p.inv.key) {
        setDb((s) => (s.chats.some((c) => c.id === p.inv.id) ? s : { ...s, chats: [{ id: p.inv.id, key: p.inv.key, name: p.inv.name || 'Чат', type: p.inv.type === 'channel' ? 'channel' : 'group', ts: Date.now() }, ...s.chats] }))
        flash('Приглашение: «' + (p.inv.name || 'чат') + '»')
        return
      }
      const chatId = dmId(ev.pubkey)
      if (p.call) { ingestCall(ev, p); return }
      if (p.pr) {
        const age = Math.floor(Date.now() / 1000) - (ev.created_at || 0)
        if (age > 180) return
        if (p.off) {
          setPresence((prev) => { if (!(ev.pubkey in prev)) return prev; const c = { ...prev }; delete c[ev.pubkey]; return c })
          setDb((s) => ({ ...s, lastSeen: { ...(s.lastSeen || {}), [ev.pubkey]: Date.now() } }))
          return
        }
        setPresence((prev) => ({ ...prev, [ev.pubkey]: Date.now() }))
        setDb((s) => {
          const prev = (s.lastSeen || {})[ev.pubkey] || 0
          if (Date.now() - prev < 20000) return s
          return { ...s, lastSeen: { ...(s.lastSeen || {}), [ev.pubkey]: Date.now() } }
        })
        return
      }
      if (p.ty) {
        const age = Math.floor(Date.now() / 1000) - (ev.created_at || 0)
        if (age > 30) return
        setTyping((t) => ({ ...t, [ev.pubkey]: { n: p.n || 'Кто-то', until: Date.now() + 4500 } }))
        return
      }
      if (p.av && !p.x && !p.a && !p.st) {
        setDb((s) => ({ ...s, avatars: { ...(s.avatars || {}), [ev.pubkey]: p.av } }))
        return
      }
      setDb((s) => {
        if (s.msgs[ev.id]) return s
        let chats = s.chats
        if (!chats.some((c) => c.id === chatId)) {
          chats = [{ id: chatId, type: 'dm', peer: ev.pubkey, name: p.n || short(ev.pubkey), auto: true, ts: Date.now() }, ...chats]
        } else if (p.n) {
          chats = chats.map((c) => (c.id === chatId && c.auto !== false ? { ...c, name: p.n } : c))
        }
        const unread = { ...(s.unread || {}) }
        if (activeRef.current !== chatId && !p.re && !p.del && !p.ed && p.pin === undefined && !p.ty && !p.rd && !p.chess) unread[chatId] = (unread[chatId] || 0) + 1
        const avatars = p.av ? { ...(s.avatars || {}), [ev.pubkey]: p.av } : s.avatars
        const msgs = { ...s.msgs }
        if (p.rd) {
          // Keep only the newest read receipt from this peer (ignore out-of-order ones).
          const incoming = p.rd || 0
          let existing = 0
          for (const [id, m] of Object.entries(msgs)) if (m.chatId === chatId && m.rd && m.pub === ev.pubkey) { if ((m.rd || 0) > existing) existing = m.rd || 0 }
          if (incoming < existing) return s
          for (const [id, m] of Object.entries(msgs)) if (m.chatId === chatId && m.rd && m.pub === ev.pubkey) delete msgs[id]
        }
        msgs[ev.id] = { id: ev.id, chatId, pub: ev.pubkey, at: ev.created_at * 1000, sent: true, n: p.n, u: p.u, x: p.x, a: p.a, st: p.st, r: p.r, re: p.re, e: p.e, del: p.del, ed: p.ed, pin: p.pin, rd: p.rd, rdm: p.rdm, av: p.av, gav: p.gav, fwd: p.fwd, sr: p.sr }
        return { ...s, chats, unread, avatars, msgs }
      })
      if (!p.rd && p.x) triggerFx(p.x)
      if (!p.rd && (p.x || p.a?.length || p.st)) {
        setTyping((t) => { if (!t[ev.pubkey]) return t; const c = { ...t }; delete c[ev.pubkey]; return c })
        const c = dbRef.current.chats.find((x) => x.id === chatId)
        if (activeRef.current !== chatId) {
          flash(`${p.n || 'Сообщение'}: ${(p.x || 'вложение').slice(0, 50)}`)
          if (!c || !c.muted) beep()
        }
        showNotify(chatId, p)
      }
      if (!p.rd && activeRef.current === chatId) sendRead()
    } catch {}
  }

  async function ingest(chat, ev, countUnread = false) {
    if (dbRef.current.msgs[ev.id]) return null
    try {
      let payload
      if (isDm(chat)) {
        payload = JSON.parse(await nip04Decrypt(dbRef.current.sk, chat.peer, ev.content))
      } else {
        let key = keyCache.current.get(chat.id)
        if (!key) { key = await importKey(chat.key); keyCache.current.set(chat.id, key) }
        payload = await open(key, ev.content)
        if (!payload || (payload.g && payload.g !== chat.id)) return null
      }
      if (!payload) return null
      if (ev.pubkey !== pub && (dbRef.current.blocked || []).includes(ev.pubkey)) return null
      const qg = (Date.now() / 1000 - (ev.created_at || 0)) > 180
      if (payload.chess && isDm(chat)) { ingestChess(chat.peer, payload.chess, payload.n, ev.id, qg); return null }
      if (payload.ttt && isDm(chat)) { ingestTtt(chat.peer, payload.ttt, payload.n, ev.id, qg); return null }
      if (payload.words && isDm(chat)) { ingestWords(chat.peer, payload.words, payload.n, ev.id, qg); return null }
      if (payload.story && isDm(chat)) { ingestStory(chat.peer, payload.story, ev.created_at * 1000); return null }
      if (payload.storySeen && isDm(chat)) { storyViewedBy(payload.storySeen, chat.peer); return null }
      if (payload.storyDel && isDm(chat)) {
        setDb((s) => ({ ...s, stories: (s.stories || []).filter((x) => x.id !== payload.storyDel) }))
        return null
      }
      if (payload.ty || payload.call || payload.pr || payload.inv || payload.rd) return null
      setDb((s) => {
        if (s.msgs[ev.id]) return s
        const unread = { ...(s.unread || {}) }
        if (countUnread && ev.pubkey !== pub && activeRef.current !== chat.id && !payload.chess) unread[chat.id] = (unread[chat.id] || 0) + 1
        return { ...s, unread, msgs: { ...s.msgs, [ev.id]: { id: ev.id, chatId: chat.id, pub: ev.pubkey, at: ev.created_at * 1000, sent: true, ...payload } } }
      })
      return payload
    } catch {
      return null
    }
  }

  async function loadOlder() {
    const chat = active
    if (!chat || olderRef.current) return
    const list = Object.values(dbRef.current.msgs).filter((m) => m.chatId === chat.id && !isControl(m))
    if (!list.length) return
    const oldest = Math.min(...list.map((m) => m.at || Date.now()))
    const until = Math.floor(oldest / 1000) - 1
    if (until <= 0) return
    olderRef.current = true
    setLoadingOlder(true)
    const el = messagesRef.current
    if (el) anchorRef.current = { h: el.scrollHeight }
    const filters = isDm(chat)
      ? [{ kinds: [4], authors: [chat.peer], '#p': [pub], until, limit: 200 }, { kinds: [4], authors: [pub], '#p': [chat.peer], until, limit: 200 }]
      : [{ kinds: [1], '#t': [chat.id], until, limit: 200 }]
    for (const f of filters) {
      await new Promise((resolve) => {
        let done = false
        let sub = null
        const finish = () => { if (done) return; done = true; try { sub && sub.close() } catch {}; resolve() }
        sub = pool.subscribeMany(activeRelays(), f, { onevent: (ev) => ingest(chat, ev), oneose: finish })
        setTimeout(finish, 4500)
      })
    }
    olderRef.current = false
    setLoadingOlder(false)
    setTimeout(() => { anchorRef.current = null }, 600)
  }

  async function retryMsg(m) {
    const ev = (dbRef.current.outbox || []).find((e) => e.id === m.id)
    if (!ev) return
    attemptsRef.current[ev.id] = 0
    setDb((s) => ({ ...s, msgs: { ...s.msgs, [m.id]: { ...s.msgs[m.id], failed: false, sent: false } } }))
    try {
      const chat = chatForEvent(ev)
      const queued = chat ? await queueEventForChat(ev, chat).catch(() => false) : false
      const ok = await publishFirst(ev).catch(() => 0)
      if (queued || ok > 0) setDb((s) => ({ ...s, outbox: (s.outbox || []).filter((e) => e.id !== ev.id), msgs: { ...s.msgs, [m.id]: { ...s.msgs[m.id], sent: true, failed: false } } }))
    } catch {}
  }

  // ================= chess (Игры) =================
  function upsertGame(id, patch) {
    setDb((s) => {
      const prev = (s.games || {})[id] || {}
      const next = { ...prev, ...patch, id, updatedAt: Date.now() }
      // A finished game can never be revived by a late/duplicate message.
      if (prev.status === 'finished' && next.status && next.status !== 'finished') next.status = 'finished'
      if (patch.status === 'finished' && prev.status !== 'finished') next.finishedAt = Date.now()
      return { ...s, games: { ...(s.games || {}), [id]: next } }
    })
  }

  function chessChat(peer, peerName) {
    return dbRef.current.chats.find((c) => c.id === dmId(peer)) || { id: dmId(peer), type: 'dm', peer, name: peerName || short(peer) }
  }

  async function sendChess(peer, msg, peerName) {
    try {
      const r = (dbRef.current.ratings || {})[pub] || 1200
      await sendRaw({ n: dbRef.current.name || '', u: dbRef.current.username || '', ts: Date.now(), i: randomId(6), chess: { ...msg, r } }, chessChat(peer, peerName))
    } catch {}
  }

  function startChess(peer, peerName) {
    if (!peer || !dbRef.current.sk) return
    const id = 'c' + randomId(8)
    const fen = new Chess().fen()
    const myColor = chessColor === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : chessColor
    const g = { id, peer, peerName: peerName || short(peer), chatId: dmId(peer), color: myColor, status: 'pending', moves: [], fen, result: null, at: Date.now(), updatedAt: Date.now(), seen: true }
    setDb((s) => ({ ...s, games: { ...(s.games || {}), [id]: g } }))
    sendChess(peer, { t: 'invite', id, color: myColor, fen, name: dbRef.current.name || '' }, peerName)
    try { sendPush(dbRef.current.sk, [peer], { title: 'Шахматы', body: (dbRef.current.name || 'Соперник') + ' приглашает в шахматы', chatId: dmId(pub), tag: 'chess' }) } catch {}
    setModal(null); setTab('games'); setChessId(id)
    flash('Приглашение отправлено')
  }

  function acceptChess(g) {
    if (!g) return
    upsertGame(g.id, { status: 'active', seen: true })
    sendChess(g.peer, { t: 'accept', id: g.id }, g.peerName)
  }

  function declineChess(g) {
    if (!g) return
    upsertGame(g.id, { status: 'finished', result: 'declined', seen: true })
    sendChess(g.peer, { t: 'decline', id: g.id }, g.peerName)
  }

  function chessFromMoves(moves, fen) {
    const c = new Chess()
    try {
      if (Array.isArray(moves) && moves.length) {
        for (const m of moves) c.move({ from: m.from, to: m.to, ...(m.promotion ? { promotion: m.promotion } : {}) })
      } else if (fen) c.load(fen)
    } catch {}
    return c
  }

  // End-of-game detection with the exact reason (mate / stalemate / repetition / 50 moves / material).
  function endInfo(chess) {
    if (chess.isCheckmate()) return { status: 'finished', result: chess.turn() === 'w' ? '0-1' : '1-0', reason: 'mate' }
    if (chess.isStalemate()) return { status: 'finished', result: '1/2-1/2', reason: 'stalemate' }
    if (chess.isInsufficientMaterial()) return { status: 'finished', result: '1/2-1/2', reason: 'material' }
    if (chess.isThreefoldRepetition()) return { status: 'finished', result: '1/2-1/2', reason: 'repetition' }
    if (chess.isDraw()) return { status: 'finished', result: '1/2-1/2', reason: 'fifty' }
    return { status: 'active', result: null, reason: null }
  }

  function playChessResultSound(result, myColor) {
    if (!result) return
    if (result === '1/2-1/2') { setTimeout(() => sfx('chess-draw'), 320); return }
    const won = (myColor === 'w' && result === '1-0') || (myColor === 'b' && result === '0-1')
    setTimeout(() => sfx(won ? 'chess-win' : 'chess-lose'), 320)
  }

  function makeChessMove(g, mv) {
    if (!g || g.status !== 'active') return
    const chess = chessFromMoves(g.moves, g.fen)
    if (chess.turn() !== g.color) return
    let res = null
    try { res = chess.move({ from: mv.from, to: mv.to, ...(mv.promotion ? { promotion: mv.promotion } : {}) }) } catch { res = null }
    if (!res) return
    const move = { from: res.from, to: res.to, ...(res.promotion ? { promotion: res.promotion } : {}), san: res.san }
    const moves = [...(g.moves || []), move]
    const info = endInfo(chess)
    upsertGame(g.id, { moves, fen: chess.fen(), status: info.status, result: info.result, reason: info.reason, drawOffer: false })
    sendChess(g.peer, { t: 'move', id: g.id, moves, fen: chess.fen(), status: info.status, result: info.result, reason: info.reason }, g.peerName)
    sfx(res.captured ? 'chess-capture' : 'chess-move')
    if (info.status === 'finished') playChessResultSound(info.result, g.color)
    else if (chess.isCheck()) setTimeout(() => sfx('chess-check'), 130)
  }

  function resignChess(g) {
    if (!g) return
    const result = g.color === 'w' ? '0-1' : '1-0'
    upsertGame(g.id, { status: 'finished', result, reason: 'resign' })
    sendChess(g.peer, { t: 'resign', id: g.id, result }, g.peerName)
    playChessResultSound(result, g.color)
    setChessId(null)
  }

  function drawChess(g, action) {
    if (!g) return
    if (action === 'offer') { upsertGame(g.id, { drawOffer: false }); sendChess(g.peer, { t: 'draw', id: g.id }, g.peerName); flash('Предложение ничьей отправлено') }
    else if (action === 'accept') { upsertGame(g.id, { status: 'finished', result: '1/2-1/2', reason: 'agreement', drawOffer: false }); sendChess(g.peer, { t: 'drawYes', id: g.id }, g.peerName); playChessResultSound('1/2-1/2', g.color); setChessId(null) }
    else if (action === 'decline') { upsertGame(g.id, { drawOffer: false }); sendChess(g.peer, { t: 'drawNo', id: g.id }, g.peerName) }
  }

  // Handle a chess payload received in a DM (live subscription, relay or worker queue).
  function ingestChess(peer, msg, peerName, evId, quiet) {
    if (!msg || !msg.id) return
    if (seenGame(evId)) return
    if (msg.r && peer && dbRef.current.ratings?.[peer] !== msg.r) {
      setDb((s) => ({ ...s, ratings: { ...(s.ratings || {}), [peer]: msg.r } }))
    }
    const cur = (dbRef.current.games || {})[msg.id]
    const name = peerName || msg.name || (cur && cur.peerName) || short(peer)
    const oppRating = msg.r || (cur && cur.oppRating) || 1200
    if (msg.t === 'invite') {
      if (cur && cur.status && cur.status !== 'invited') return
      const base = cur || { id: msg.id, peer, peerName: name, chatId: dmId(peer), color: msg.color === 'w' ? 'b' : 'w', moves: [], fen: msg.fen || new Chess().fen(), at: Date.now() }
      upsertGame(msg.id, { ...base, peer, peerName: name, chatId: dmId(peer), oppRating, status: 'invited', seen: false })
      if (!quiet) { flash('Приглашение в шахматы: ' + name); try { beep() } catch {} }
      return
    }
    if (!cur) return
    // Resync handshake: after a lost move both sides used to wait forever.
    // Each side sends its position; the one that is behind catches up, and the
    // one that is ahead replies with the missing moves.
    if (msg.t === 'sync') {
      const moves = Array.isArray(msg.moves) ? msg.moves : []
      const curLen = (cur.moves || []).length
      const ahead = moves.length > curLen || (moves.length === curLen && msg.status === 'finished' && cur.status !== 'finished')
      if (cur.status !== 'finished' && ahead) {
        const chess = new Chess()
        try { for (const m of moves) chess.move({ from: m.from, to: m.to, ...(m.promotion ? { promotion: m.promotion } : {}) }) } catch { return }
        const info = endInfo(chess)
        const status = msg.status === 'finished' || info.status === 'finished' ? 'finished' : 'active'
        upsertGame(msg.id, { moves, fen: chess.fen(), status, result: msg.result || info.result, reason: msg.reason || info.reason, oppRating, drawOffer: false, seen: false })
      } else if (cur.status !== 'invited' && moves.length < curLen) {
        sendChess(peer, { t: 'state', id: cur.id, moves: cur.moves || [], fen: cur.fen, status: cur.status, result: cur.result || null, reason: cur.reason || null }, name)
      }
      return
    }
    if (msg.t === 'state') {
      if (cur.status === 'finished') return
      const moves = Array.isArray(msg.moves) ? msg.moves : []
      const chess = new Chess()
      try { for (const m of moves) chess.move({ from: m.from, to: m.to, ...(m.promotion ? { promotion: m.promotion } : {}) }) } catch { return }
      const info = endInfo(chess)
      const status = msg.status === 'finished' || info.status === 'finished' ? 'finished' : 'active'
      if (moves.length < (cur.moves || []).length) return
      if (moves.length === (cur.moves || []).length && status !== 'finished') return
      upsertGame(msg.id, { moves, fen: chess.fen(), status, result: msg.result || info.result, reason: msg.reason || info.reason, oppRating, drawOffer: false, seen: false })
      return
    }
    if (msg.t === 'accept') { upsertGame(msg.id, { status: 'active', seen: false }); if (!quiet) flash(name + ' принял игру'); return }
    if (msg.t === 'decline') { upsertGame(msg.id, { status: 'finished', result: 'declined', seen: false }); if (!quiet) flash(name + ' отклонил игру'); return }
    if (msg.t === 'move') {
      if (cur.status === 'finished') return
      // Never let a stale or duplicate move message roll the position back.
      if ((msg.moves || []).length <= (cur.moves || []).length) return
      const chess = new Chess()
      try { for (const m of (msg.moves || [])) chess.move({ from: m.from, to: m.to, ...(m.promotion ? { promotion: m.promotion } : {}) }) } catch { return }
      const info = endInfo(chess)
      upsertGame(msg.id, { moves: msg.moves || [], fen: chess.fen(), status: info.status, result: info.result, reason: info.reason, oppRating, drawOffer: false, seen: false })
      if (!quiet) {
        const hist = chess.history({ verbose: true })
        const lastMv = hist[hist.length - 1]
        sfx(lastMv && lastMv.captured ? 'chess-capture' : 'chess-move')
        if (info.status === 'finished') playChessResultSound(info.result, cur.color)
        else if (chess.isCheck()) setTimeout(() => sfx('chess-check'), 130)
      }
      return
    }
    if (msg.t === 'resign') {
      const result = msg.result || (cur.color === 'w' ? '0-1' : '1-0')
      upsertGame(msg.id, { status: 'finished', result, reason: 'resign', oppRating, seen: false })
      if (!quiet) { flash(name + ' сдался'); playChessResultSound(result, cur.color) }
      return
    }
    if (msg.t === 'draw') { upsertGame(msg.id, { drawOffer: true, seen: false }); if (!quiet) flash(name + ' предлагает ничью'); return }
    if (msg.t === 'drawYes') { upsertGame(msg.id, { status: 'finished', result: '1/2-1/2', reason: 'agreement', drawOffer: false, oppRating, seen: false }); if (!quiet) { flash('Ничья'); playChessResultSound('1/2-1/2', cur.color) } return }
    if (msg.t === 'drawNo') { upsertGame(msg.id, { drawOffer: false }); if (!quiet) flash(name + ' отклонил ничью'); return }
  }

  async function sendGame(peer, key, msg, peerName) {
    try {
      await sendRaw({ n: dbRef.current.name || '', u: dbRef.current.username || '', ts: Date.now(), i: randomId(6), [key]: msg }, chessChat(peer, peerName))
    } catch {}
  }
  function seenGame(evId) {
    if (!evId) return false
    if (chessSeenRef.current.has(evId)) return true
    chessSeenRef.current.add(evId)
    if (chessSeenRef.current.size > 400) chessSeenRef.current = new Set([...chessSeenRef.current].slice(-200))
    // Persist across launches so replayed relay events are not handled (and flashed) again.
    try {
      const key = 'ms.gameSeen.' + pub
      let arr = JSON.parse(localStorage.getItem(key) || '[]')
      if (!Array.isArray(arr)) arr = []
      if (arr.includes(evId)) return true
      arr.push(evId)
      if (arr.length > 300) arr = arr.slice(-200)
      localStorage.setItem(key, JSON.stringify(arr))
    } catch {}
    return false
  }

  // ===== крестики-нолики =====
  function startTtt(peer, peerName) {
    if (!peer || !dbRef.current.sk) return
    const id = 't' + randomId(8)
    const g = { id, type: 'ttt', peer, peerName: peerName || short(peer), chatId: dmId(peer), color: 'x', board: Array(9).fill(''), turn: 'x', status: 'pending', result: null, at: Date.now(), updatedAt: Date.now(), seen: true }
    setDb((s) => ({ ...s, games: { ...(s.games || {}), [id]: g } }))
    sendGame(peer, 'ttt', { t: 'invite', id, color: 'x' }, peerName)
    setModal(null); setTab('games'); setChessId(id)
    flash('Приглашение отправлено')
  }
  function makeTttMove(g, cell) {
    if (!g || g.status !== 'active' || g.turn !== g.color) return
    const board = (g.board || Array(9).fill('')).slice()
    if (board[cell]) return
    board[cell] = g.color
    const w = tttWinner(board)
    const turn = g.color === 'x' ? 'o' : 'x'
    let status = 'active'
    let result = null
    if (w) { status = 'finished'; result = w.mark }
    upsertGame(g.id, { board, turn, status, result, seen: true })
    sendGame(g.peer, 'ttt', { t: 'move', id: g.id, board, turn, status, result }, g.peerName)
    sfx(w ? (result === g.color ? 'chess-win' : 'chess-draw') : 'chess-move')
  }
  function ingestTtt(peer, msg, peerName, evId, quiet) {
    if (!msg || !msg.id) return
    if (seenGame(evId)) return
    const cur = (dbRef.current.games || {})[msg.id]
    const name = peerName || msg.name || (cur && cur.peerName) || short(peer)
    if (msg.t === 'invite') {
      if (cur && cur.status && cur.status !== 'invited') return
      const base = cur || { id: msg.id, type: 'ttt', peer, peerName: name, chatId: dmId(peer), color: msg.color === 'x' ? 'o' : 'x', board: Array(9).fill(''), turn: 'x', at: Date.now() }
      upsertGame(msg.id, { ...base, peer, peerName: name, chatId: dmId(peer), type: 'ttt', status: 'invited', seen: false })
      if (!quiet) { flash('Приглашение в крестики-нолики: ' + name); try { beep() } catch {} }
      return
    }
    if (!cur) return
    if (msg.t === 'sync') {
      const board = Array.isArray(msg.board) ? msg.board.slice(0, 9) : []
      const filled = board.filter(Boolean).length
      const curFilled = (cur.board || []).filter(Boolean).length
      const ahead = filled > curFilled || (filled === curFilled && msg.status === 'finished' && cur.status !== 'finished')
      if (cur.status !== 'finished' && ahead) {
        const w = tttWinner(board)
        const status = msg.status === 'finished' || w ? 'finished' : 'active'
        upsertGame(msg.id, { board, turn: msg.turn || cur.turn, status, result: msg.result || (w && w.mark) || null, seen: false })
      } else if (cur.status !== 'invited' && filled < curFilled) {
        sendGame(peer, 'ttt', { t: 'state', id: cur.id, board: cur.board, turn: cur.turn, status: cur.status, result: cur.result || null }, name)
      }
      return
    }
    if (msg.t === 'state') {
      if (cur.status === 'finished') return
      const board = Array.isArray(msg.board) ? msg.board.slice(0, 9) : []
      const filled = board.filter(Boolean).length
      if (filled < (cur.board || []).filter(Boolean).length) return
      if (filled === (cur.board || []).filter(Boolean).length && msg.status !== 'finished') return
      const w = tttWinner(board)
      const status = msg.status === 'finished' || w ? 'finished' : 'active'
      upsertGame(msg.id, { board, turn: msg.turn || cur.turn, status, result: msg.result || (w && w.mark) || null, seen: false })
      return
    }
    if (msg.t === 'accept') { upsertGame(msg.id, { status: 'active', seen: false }); if (!quiet) flash(name + ' принял игру'); return }
    if (msg.t === 'decline') { upsertGame(msg.id, { status: 'finished', result: 'declined', seen: false }); if (!quiet) flash(name + ' отклонил игру'); return }
    if (msg.t === 'move') {
      if (cur.status === 'finished') return
      upsertGame(msg.id, { board: msg.board, turn: msg.turn, status: msg.status, result: msg.result, seen: false })
      return
    }
  }

  // ===== игра «Слова» =====
  function startWords(peer, peerName) {
    if (!peer || !dbRef.current.sk) return
    const id = 'w' + randomId(8)
    const g = { id, type: 'words', peer, peerName: peerName || short(peer), chatId: dmId(peer), chain: [], turn: pub, status: 'pending', at: Date.now(), updatedAt: Date.now(), seen: true }
    setDb((s) => ({ ...s, games: { ...(s.games || {}), [id]: g } }))
    sendGame(peer, 'words', { t: 'invite', id, turn: pub }, peerName)
    setModal(null); setTab('games'); setChessId(id)
    flash('Приглашение отправлено')
  }
  function sendWord(g, w) {
    if (!g || g.status !== 'active' || g.turn !== pub) return
    const word = String(w || '').trim().toLowerCase()
    if (!word) return
    const chain = g.chain || []
    if (chain.length) {
      const need = String(chain[chain.length - 1].w).slice(-1).toLowerCase()
      if (word[0] !== need) { flash('Нужно слово на «' + need.toUpperCase() + '»'); return }
    }
    if (chain.some((c) => c.w === word)) { flash('Это слово уже было'); return }
    const next = [...chain, { w: word, by: pub }]
    upsertGame(g.id, { chain: next, turn: g.peer, status: 'active', seen: true })
    sendGame(g.peer, 'words', { t: 'word', id: g.id, w: word, chain: next, turn: g.peer }, g.peerName)
    sfx('chess-move')
  }
  function endWords(g) {
    if (!g) return
    upsertGame(g.id, { status: 'finished', seen: true })
    sendGame(g.peer, 'words', { t: 'end', id: g.id }, g.peerName)
    setChessId(null)
  }
  function ingestWords(peer, msg, peerName, evId, quiet) {
    if (!msg || !msg.id) return
    if (seenGame(evId)) return
    const cur = (dbRef.current.games || {})[msg.id]
    const name = peerName || msg.name || (cur && cur.peerName) || short(peer)
    if (msg.t === 'invite') {
      if (cur && cur.status && cur.status !== 'invited') return
      const base = cur || { id: msg.id, type: 'words', peer, peerName: name, chatId: dmId(peer), chain: [], turn: peer, at: Date.now() }
      upsertGame(msg.id, { ...base, peer, peerName: name, chatId: dmId(peer), type: 'words', status: 'invited', turn: peer, seen: false })
      if (!quiet) { flash('Приглашение в «Слова»: ' + name); try { beep() } catch {} }
      return
    }
    if (!cur) return
    if (msg.t === 'sync') {
      const chain = Array.isArray(msg.chain) ? msg.chain : []
      const curLen = (cur.chain || []).length
      const ahead = chain.length > curLen || (chain.length === curLen && msg.status === 'finished' && cur.status !== 'finished')
      if (cur.status !== 'finished' && ahead) {
        upsertGame(msg.id, { chain, turn: msg.turn || cur.turn, status: msg.status === 'finished' ? 'finished' : 'active', seen: false })
      } else if (cur.status !== 'invited' && chain.length < curLen) {
        sendGame(peer, 'words', { t: 'state', id: cur.id, chain: cur.chain || [], turn: cur.turn, status: cur.status }, name)
      }
      return
    }
    if (msg.t === 'state') {
      if (cur.status === 'finished') return
      const chain = Array.isArray(msg.chain) ? msg.chain : []
      if (chain.length < (cur.chain || []).length) return
      if (chain.length === (cur.chain || []).length && msg.status !== 'finished') return
      upsertGame(msg.id, { chain, turn: msg.turn || cur.turn, status: msg.status === 'finished' ? 'finished' : 'active', seen: false })
      return
    }
    if (msg.t === 'accept') { upsertGame(msg.id, { status: 'active', seen: false }); if (!quiet) flash(name + ' принял игру'); return }
    if (msg.t === 'decline') { upsertGame(msg.id, { status: 'finished', result: 'declined', seen: false }); if (!quiet) flash(name + ' отклонил игру'); return }
    if (msg.t === 'word') {
      if (cur.status === 'finished') return
      const chain = cur.chain || []
      const prev = chain.length ? String(chain[chain.length - 1].w) : ''
      const w = String(msg.w || '').toLowerCase()
      if (!w) return
      if (prev && w[0] !== prev.slice(-1)) return
      if (chain.some((c) => c.w === w)) return
      upsertGame(msg.id, { chain: [...chain, { w, by: peer }], turn: msg.turn || peer, status: 'active', seen: false })
      return
    }
    if (msg.t === 'end') { upsertGame(msg.id, { status: 'finished', seen: false }); if (!quiet) flash(name + ' завершил игру'); return }
  }

  function startByKind(peer, name) {
    if (gameKind === 'ttt') startTtt(peer, name)
    else if (gameKind === 'words') startWords(peer, name)
    else startChess(peer, name)
  }
  function acceptGame(g) {
    if (!g) return
    upsertGame(g.id, { status: 'active', seen: true })
    if (g.type === 'ttt') sendGame(g.peer, 'ttt', { t: 'accept', id: g.id }, g.peerName)
    else if (g.type === 'words') sendGame(g.peer, 'words', { t: 'accept', id: g.id }, g.peerName)
    else sendChess(g.peer, { t: 'accept', id: g.id }, g.peerName)
  }
  function declineGame(g) {
    if (!g) return
    upsertGame(g.id, { status: 'finished', result: 'declined', seen: true })
    if (g.type === 'ttt') sendGame(g.peer, 'ttt', { t: 'decline', id: g.id }, g.peerName)
    else if (g.type === 'words') sendGame(g.peer, 'words', { t: 'decline', id: g.id }, g.peerName)
    else sendChess(g.peer, { t: 'decline', id: g.id }, g.peerName)
  }

  function toggleBlock(pubkey) {
    if (!pubkey) return
    const was = (dbRef.current.blocked || []).includes(pubkey)
    setDb((s) => {
      const b = new Set(s.blocked || [])
      if (was) b.delete(pubkey); else b.add(pubkey)
      return { ...s, blocked: [...b] }
    })
    flash(was ? 'Пользователь разблокирован' : 'Пользователь заблокирован')
  }

  async function deleteMsg(m) {
    if (!m) return
    if (!confirm('Удалить сообщение у всех участников?')) { setSheet(null); return }
    await sendRaw({ n: db.name || 'Без имени', u: db.username || '', ts: Date.now(), i: randomId(6), del: m.id })
    setSheet(null)
  }

  async function pinMsg(m) {
    if (!m) return
    await sendRaw({ n: db.name || 'Без имени', u: db.username || '', ts: Date.now(), i: randomId(6), pin: m.id })
    setSheet(null)
  }

  async function unpinMsg() {
    await sendRaw({ n: db.name || 'Без имени', u: db.username || '', ts: Date.now(), i: randomId(6), pin: '' })
  }

  async function inviteMember(peer, chat) {
    if (!peer || !chat || !db.sk) return
    const payload = { n: db.name || '', u: db.username || '', ts: Date.now(), i: randomId(6), inv: { id: chat.id, key: chat.key, name: chat.name, type: chat.type } }
    try {
      const content = await nip04Encrypt(db.sk, peer, JSON.stringify(payload))
      const ev = finalizeEvent({ kind: 4, created_at: Math.floor(Date.now() / 1000), tags: [['p', peer]], content }, hexToBytes(db.sk))
      const ok = await publish(ev)
      flash(ok > 0 ? 'Приглашение отправлено' : 'Не удалось отправить')
    } catch { flash('Не удалось отправить') }
  }

  function removePending(id) {
    setPending((list) => list.filter((p) => p.id !== id))
  }

  async function addPending(kind, file, extra = {}) {
    const autoSend = !!extra.autoSend
    const id = randomId(6)
    let blob = file
    let w = extra.w
    let h = extra.h
    if (kind === 'photo') {
      const c = await compressImage(file)
      blob = c.blob
      w = c.w
      h = c.h
    }
    if (kind === 'video' && !extra.poster) {
      try { extra = { ...extra, poster: await makePoster(file) } } catch {}
    }
    const url = URL.createObjectURL(blob)
    const item = {
      id, kind,
      name: file.name || extra.name || 'файл',
      mime: blob.type || file.type || 'application/octet-stream',
      size: blob.size, w, h, dur: extra.dur, wv: extra.wv, tr: extra.tr, poster: extra.poster,
      url, status: 'uploading', path: '', k: ''
    }
    if (!autoSend) setPending((list) => [...list, item])
    const doUpload = async () => {
      let lastErr = null
      for (let i = 0; i < 3; i++) {
        try { return await uploadEncrypted(blob, db.sk) } catch (e) { lastErr = e; await new Promise((r) => setTimeout(r, 1200 * (i + 1))) }
      }
      throw lastErr
    }

    // Auto-send (voice / video note): show the message instantly with the local file,
    // then upload in the background and swap in the real attachment.
    if (autoSend) {
      const chatId = activeRef.current
      const chat = (dbRef.current.chats || []).find((c) => c.id === chatId)
      const localId = 'local_' + id
      const att = { kind, url, name: item.name, mime: item.mime, size: item.size, w, h, dur: extra.dur, wv: extra.wv, tr: extra.tr, poster: extra.poster }
      setDb((s) => ({ ...s, msgs: { ...s.msgs, [localId]: { id: localId, pub, chatId, at: Date.now(), sent: false, uploading: true, n: dbRef.current.name || 'Без имени', u: dbRef.current.username || '', a: [att] } } }))
      try {
        const up = await doUpload()
        prime(up.path, url)
        storeBlob(up.path, blob)
        const realAtt = { kind, path: up.path, k: up.k, name: item.name, mime: item.mime, size: item.size, w, h, dur: extra.dur, wv: extra.wv, tr: extra.tr }
        if (chat) await sendRaw({ n: dbRef.current.name || 'Без имени', u: dbRef.current.username || '', x: '', ts: Date.now(), i: randomId(6), a: [realAtt] }, chat, localId)
        else setDb((s) => { const c = { ...s.msgs }; delete c[localId]; return { ...s, msgs: c } })
      } catch {
        setDb((s) => ({ ...s, msgs: { ...s.msgs, [localId]: { ...(s.msgs[localId] || {}), uploading: false, failed: true } } }))
        flash('Не удалось отправить — проверь связь')
      }
      return
    }

    try {
      const up = await doUpload()
      prime(up.path, url)
      storeBlob(up.path, blob)
      setPending((list) => list.map((p) => (p.id === id ? { ...p, ...up, status: 'ready' } : p)))
    } catch {
      setPending((list) => list.map((p) => (p.id === id ? { ...p, status: 'error' } : p)))
    }
  }

  async function onPickPhotos(e) {
    const files = [...(e.target.files || [])]
    e.target.value = ''
    setAttachOpen(false)
    if (files.length === 1 && files[0].type.startsWith('image/')) {
      setEditor({ file: files[0], url: URL.createObjectURL(files[0]), rot: 0, filter: 'none', caption: '' })
      return
    }
    await Promise.all(files.map(async (f) => {
      if (f.type.startsWith('image/')) return addPending('photo', f)
      if (f.type.startsWith('video/')) {
        if (f.size > 2048 * 1024 * 1024) return flash('Видео больше 2 ГБ')
        setVideoEdit({ file: f, url: URL.createObjectURL(f), name: f.name, mime: f.type, size: f.size })
        return
      }
      if (f.size > 2048 * 1024 * 1024) return flash('Файл больше 2 ГБ')
      return addPending('file', f)
    }))
  }

  async function onPickFiles(e) {
    const files = [...(e.target.files || [])]
    e.target.value = ''
    setAttachOpen(false)
    await Promise.all(files.map((f) => {
      if (f.size > 2048 * 1024 * 1024) return flash('Файл больше 2 ГБ')
      return addPending('file', f)
    }))
  }

  async function submit() {
    if (editing) {
      const text = draft.trim()
      if (!text) return
      const target = editing
      setEditing(null)
      setDraft('')
      clearDraft(active.id)
      await sendRaw({ n: db.name || 'Без имени', u: db.username || '', x: text, ts: Date.now(), i: randomId(6), ed: target.id })
      return
    }
    const text = draft.trim()
    if (!text && !pending.length) return
    if (pending.some((p) => p.status === 'uploading')) return flash('Вложение ещё загружается…')
    if (pending.some((p) => p.status === 'error')) return flash('Убери вложение с ошибкой')
    if (!pending.length) { await send(); try { inputRef.current?.focus() } catch {} return }
    const atts = pending.filter((p) => p.path).map((p) => ({
      kind: p.kind, path: p.path, k: p.k, name: p.name, mime: p.mime,
      size: p.size, w: p.w, h: p.h, dur: p.dur, wv: p.wv, tr: p.tr, poster: p.poster
    }))
    setPending([])
    await send(text, atts)
  }

  async function startVnote() {
    await ensurePerms()
    setAttachOpen(false)
    sfx('shutter')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 480 }, height: { ideal: 480 }, frameRate: { ideal: 24 }, facingMode: 'user' },
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      })
      vnoteStreamRef.current = stream
      const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
        ? 'video/webm;codecs=vp9,opus'
        : MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus') ? 'video/webm;codecs=vp8,opus' : ''
      const mr = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 700000, audioBitsPerSecond: 64000 } : { videoBitsPerSecond: 700000, audioBitsPerSecond: 64000 })
      const chunks = []
      const started = Date.now()
      let cancelled = false
      mr.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop())
        clearInterval(vnoteTimerRef.current)
        setVnoteSec(0)
        vnoteStreamRef.current = null
        if (cancelled) { setVnote(null); return }
        const blob = new Blob(chunks, { type: mr.mimeType || 'video/webm' })
        const dur = Math.max(1, Math.round((Date.now() - started) / 1000))
        if (blob.size < 2000) { flash('Кружок не записался — попробуй ещё раз'); setVnote(null); return }
        setVnote({ blob, url: URL.createObjectURL(blob), dur })
      }
      // Let the camera/mic pipeline settle so activation sounds are not recorded.
      await new Promise((r) => setTimeout(r, 280))
      mr.start(250)
      vnoteRecRef.current = { mr, cancel: () => { cancelled = true } }
      setVnote({ state: 'rec' })
      vnoteTimerRef.current = setInterval(() => setVnoteSec(Math.floor((Date.now() - started) / 1000)), 500)
      setTimeout(() => { try { if (mr.state === 'recording') mr.stop() } catch {} }, 60000)
    } catch { flash('Нет доступа к камере') }
  }

  function stopVnote() {
    const r = vnoteRecRef.current
    if (r && r.mr && r.mr.state === 'recording') {
      try { r.mr.requestData() } catch {}
      setTimeout(() => { try { if (r.mr.state === 'recording') r.mr.stop() } catch {} }, 260)
    }
  }
  function cancelVnote() {
    if (vnoteRecRef.current) vnoteRecRef.current.cancel()
    vnoteRecRef.current?.mr?.stop()
    clearInterval(vnoteTimerRef.current)
    setVnote(null)
  }

  async function runAi(mode, extra) {
    const text = mode === 'write' ? '' : draft
    const prompt = (mode === 'style' || mode === 'write') ? String(extra || '').trim() : ''
    if (mode !== 'write' && !text.trim()) { flash('Сначала напиши текст'); return }
    setAiOpen(false); setAiMode(null); setAiInput('')
    setAiBusy(true)
    const target = WORKER + '/ai'
    const body = JSON.stringify({ mode, text, prompt })
    const ask = async () => {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 30000)
      try {
        const res = await fetch(target, {
          method: 'POST',
          headers: { Authorization: nip98Header(target, 'POST', dbRef.current.sk), 'Content-Type': 'application/json' },
          body,
          signal: ctrl.signal
        })
        if (!res.ok) throw new Error('ai')
        return await res.json()
      } finally { clearTimeout(timer) }
    }
    try {
      let d = null
      try { d = await ask() } catch { await new Promise((r) => setTimeout(r, 900)); d = await ask() }
      if (d && d.text) { setDraft(d.text); saveDraft(d.text); sfx('tap') }
    } catch { flash('ИИ не ответил — попробуй позже') }
    setAiBusy(false)
  }

  async function translateMsg(m) {
    setSheet(null)
    const text = m && m.x
    if (!text) return
    const to = dbRef.current.translateTo || 'ru'
    setTrans((t) => ({ ...t, [m.id]: { loading: true, to } }))
    let from = ''
    // 1) Google Translate (public endpoint, CORS *). Works from the device IP.
    try {
      const parts = []
      let rest = String(text)
      let first = true
      while (rest) {
        let chunk = rest.slice(0, 1400)
        if (rest.length > 1400) {
          const cut = chunk.lastIndexOf(' ')
          if (cut > 400) chunk = chunk.slice(0, cut)
        }
        rest = rest.slice(chunk.length)
        const res = await fetch(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(to)}&dt=t&q=${encodeURIComponent(chunk)}`)
        if (!res.ok) throw new Error('g')
        const data = await res.json()
        if (first) { from = (data && data[2]) || ''; first = false }
        parts.push(Array.isArray(data && data[0]) ? data[0].map((s) => (s && s[0]) || '').join('') : '')
      }
      const out = parts.join(' ').trim()
      if (out) { setTrans((t) => ({ ...t, [m.id]: { text: out, from, to } })); return }
    } catch {}
    // 2) MyMemory fallback (free, auto-detect, CORS *).
    try {
      const res = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent('Autodetect|' + to)}`)
      if (res.ok) {
        const data = await res.json()
        const out = (data && data.responseData && data.responseData.translatedText) || ''
        if (out) { setTrans((t) => ({ ...t, [m.id]: { text: out, from: (data.responseData.detectedLanguage) || '', to } })); return }
      }
    } catch {}
    setTrans((t) => ({ ...t, [m.id]: { error: true } }))
  }

  async function transcribeMsg(m) {
    setSheet(null)
    const at = (m.a || []).find((x) => x.kind === 'voice' || x.kind === 'videonote')
    if (!at) return
    setTrs((t) => ({ ...t, [m.id]: { loading: true } }))
    const target = WORKER + '/transcribe'
    try {
      const url = await mediaUrl(at, dbRef.current.sk)
      const blob = await (await fetch(url)).blob()
      const res = await fetch(target, {
        method: 'POST',
        headers: { Authorization: nip98Header(target, 'POST', dbRef.current.sk), 'Content-Type': blob.type || 'audio/webm' },
        body: blob
      })
      if (!res.ok) throw new Error('transcribe')
      const d = await res.json()
      setTrs((t) => ({ ...t, [m.id]: { text: d.text || '' } }))
    } catch {
      setTrs((t) => ({ ...t, [m.id]: { error: true } }))
    }
  }

  async function sendEditor(opts) {
    const ed = editor
    if (!ed) return
    setEditor(null)
    setBusy('Отправка фото…')
    try {
      const fcss = (PHOTO_FILTERS.find((x) => x.id === (opts?.filter || ed.filter)) || PHOTO_FILTERS[0]).css
      const blob = await renderAnnotated(ed.file, opts?.rot ?? ed.rot, fcss, opts?.annos || [], opts?.displayW || 0)
      const up = await uploadEncrypted(blob, db.sk)
      storeBlob(up.path, blob)
      setBusy('')
      await send(opts?.caption || '', [{ kind: 'photo', ...up, name: 'photo.jpg', mime: 'image/jpeg', size: blob.size }])
    } catch {
      setBusy('')
      flash('Не удалось отправить фото')
    }
  }

  async function updateApp() {
    // Always download through workers.dev: pages.dev is blocked by some RU ISPs.
    // The cache-buster stops an edge node from serving the previous build right
    // after a release, which used to look like a "corrupted file".
    const url = WORKER + '/apk?cb=' + Date.now()
    if (Capacitor.isNativePlatform()) {
      setBusy('Скачиваю обновление…')
      try {
        await Promise.race([
          Perms.install({ url }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 180000))
        ])
        setBusy('')
        flash('Открываю установщик — разреши установку')
        return
      } catch {
        setBusy('')
        flash('Не удалось скачать — открываю страницу загрузки')
        openExternal(WORKER + '/download')
        return
      }
    }
    openExternal(url)
  }

  async function clearMediaCache() {
    try {
      const keys = await caches.keys()
      await Promise.all(keys.filter((k) => k.startsWith('ms-media')).map((k) => caches.delete(k)))
      flash('Кеш медиа очищен')
    } catch { flash('Не удалось очистить') }
  }

  async function sendVnote() {
    const blob = vnote?.blob
    const dur = vnote?.dur || 0
    if (!blob) return
    if (blob.size < 1000) { setVnote(null); return flash('Кружок пустой — попробуй ещё раз') }
    setVnote(null)
    await addPending('videonote', blob, { dur, name: 'videonote', autoSend: true })
  }

  const [galleryOpen, setGalleryOpen] = useState(false)
  const [galleryItems, setGalleryItems] = useState([])
  const [gallerySel, setGallerySel] = useState([])
  const [galleryLoading, setGalleryLoading] = useState(false)
  const [galleryTried, setGalleryTried] = useState(false)
  const [galTile, setGalTile] = useState(110)
  const [galVisible, setGalVisible] = useState(60)

  // Gallery tiles: measure the real grid width so tiles are exactly square
  // (the Android WebView does not honour aspect-ratio).
  useLayoutEffect(() => {
    if (!galleryOpen) return
    const g = galGridRef.current
    if (!g) return
    const w = g.clientWidth
    if (w) setGalTile(Math.max(72, Math.floor((w - 8) / 3)))
  }, [galleryOpen, galleryItems.length])

  async function openGallery() {
    setAttachOpen(false)
    if (!Capacitor.isNativePlatform()) { photoRef.current?.click(); return }
    setGalleryOpen(true)
    const gridW = Math.min(window.innerWidth || 390, 520) - 36
    setGalTile(Math.max(72, Math.floor((gridW - 8) / 3)))
    setGalVisible(60)
    if (galleryTried) return
    setGalleryTried(true)
    setGalleryLoading(true)
    try {
      const res = await NativeGallery.list({ limit: 600 })
      const items = (res.items || []).map((it) => ({
        ...it,
        thumbSrc: '',
        uriSrc: Capacitor.convertFileSrc(it.uri)
      }))
      setGalleryItems(items)
      setGalleryLoading(false)
      loadGalleryThumbs(items)
    } catch {
      setGalleryLoading(false)
      flash('Нет доступа к галерее')
    }
  }

  async function loadGalleryThumbs(items) {
    const gen = ++galGenRef.current
    const BATCH = 24
    for (let off = 0; off < items.length; off += BATCH) {
      if (gen !== galGenRef.current) return
      const chunk = items.slice(off, off + BATCH)
      let thumbs = []
      try {
        const r = await NativeGallery.thumbs({ items: chunk.map((it) => ({ uri: it.uri, id: it.id })) })
        thumbs = r.thumbs || []
      } catch { return }
      if (gen !== galGenRef.current) return
      const map = {}
      chunk.forEach((it, i) => { if (thumbs[i]) map[it.uri] = Capacitor.convertFileSrc(thumbs[i]) })
      if (Object.keys(map).length) {
        setGalleryItems((list) => list.map((it) => (map[it.uri] ? { ...it, thumbSrc: map[it.uri] } : it)))
      }
      await new Promise((r) => setTimeout(r, 0))
    }
  }

  function toggleGal(uri) {
    setGallerySel((s) => (s.includes(uri) ? s.filter((x) => x !== uri) : [...s, uri]))
    sfx('tap')
  }

  async function openCamera() {
    setAttachOpen(false)
    await ensurePerms()
    setCameraOpen(true)
  }

  async function sendFromGallery() {
    const items = galleryItems.filter((it) => gallerySel.includes(it.uri))
    setGalleryOpen(false)
    setGallerySel([])
    const single = items.length === 1 ? items[0] : null
    // A single video goes through the editor (streamed from disk — never loaded fully into memory).
    if (single && single.kind === 'video') {
      setVideoEdit({ uri: single.uri, url: Capacitor.convertFileSrc(single.uri), name: single.name, mime: single.mime, size: single.size })
      return
    }
    // A single photo opens the photo editor (rotate / filter / caption).
    if (single && single.kind === 'photo') {
      try {
        const blob = await (await fetch(Capacitor.convertFileSrc(single.uri))).blob()
        const file = new File([blob], single.name || 'photo.jpg', { type: single.mime || blob.type || 'image/jpeg' })
        setEditor({ file, url: URL.createObjectURL(file), rot: 0, filter: 'none', caption: '' })
      } catch { flash('Не удалось открыть фото') }
      return
    }
    for (const it of items) {
      try {
        const mime = it.mime || 'application/octet-stream'
        const res = await fetch(Capacitor.convertFileSrc(it.uri))
        const blob = await res.blob()
        const file = new File([blob], it.name || 'file', { type: mime || blob.type })
        if (it.kind === 'video') await addPending('video', file)
        else if (mime.startsWith('image/')) await addPending('photo', file)
        else await addPending('file', file)
      } catch { flash('Не удалось прочитать файл') }
    }
  }

  async function sendVideoEdit(opts) {
    const v = videoEdit
    setVideoEdit(null)
    if (!v) return
    const wantTrim = opts && opts.end > opts.start + 0.3
    const muted = !!(opts && opts.muted)
    const dur = opts && opts.end ? opts.end - opts.start : undefined
    let file = v.file || null
    let trim = wantTrim ? [Number(opts.start.toFixed(2)), Number(opts.end.toFixed(2))] : null

    if (opts && opts.compress) {
      setBusy('Сжимаю видео… 0%')
      let lastPct = -1
      try {
        const blob = await compressVideo(v.url, {
          maxDim: 720, bitrate: 1400000,
          start: opts.start || 0, end: opts.end || 0, muted,
          onProgress: (p) => { const pc = Math.round(p * 100); if (pc !== lastPct) { lastPct = pc; setBusy('Сжимаю видео… ' + pc + '%') } }
        })
        file = new File([blob], (v.name || 'video') + '.webm', { type: 'video/webm' })
        trim = null // already trimmed during re-encode
      } catch { /* fall back to the original below */ }
      setBusy('')
    }

    if (!file && v.uri) {
      try {
        const blob = await (await fetch(Capacitor.convertFileSrc(v.uri))).blob()
        file = new File([blob], v.name || 'video.mp4', { type: v.mime || blob.type || 'video/mp4' })
      } catch {}
    }
    if (!file) { flash('Не удалось подготовить видео'); return }
    await addPending('video', file, { trim, muted, dur })
  }

  function packLink(pack) {
    return `${location.origin}${location.pathname}#pack=${pack.owner}.${pack.id}`
  }

  function publishPack(pack) {
    try {
      const ev = finalizeEvent({
        kind: 1,
        created_at: Math.floor(Date.now() / 1000),
        tags: [['t', 'mspack:' + pack.id]],
        content: JSON.stringify({ n: pack.name, s: pack.stickers.map((x) => ({ p: x.path, k: x.k, z: x.size, m: x.mime })) })
      }, hexToBytes(db.sk))
      publish(ev).catch(() => {})
    } catch {}
  }

  async function createPack(files) {
    const list = [...(files || [])].filter((f) => f.type.startsWith('image/'))
    if (!list.length) return
    setBusy('Готовим набор…')
    try {
      const stickers = []
      for (const f of list.slice(0, 60)) {
        const { blob } = await compressImage(f, 512, 0.85)
        const up = await uploadEncrypted(blob, db.sk)
        storeBlob(up.path, blob)
        stickers.push({ path: up.path, k: up.k, size: blob.size, mime: blob.type || 'image/jpeg' })
      }
      const id = randomId(8)
      const pack = { id, name: (packName.trim() || 'Мой набор'), owner: pub, stickers, ts: Date.now() }
      setDb((s) => ({ ...s, stickerPacks: [...(s.stickerPacks || []).filter((p) => p.id !== id), pack] }))
      publishPack(pack)
      setPackName('')
      flash('Набор создан: ' + pack.name)
    } catch { flash('Не удалось создать набор') }
    setBusy('')
  }

  async function addPackByLink(raw) {
    const m = String(raw).match(/pack=([0-9a-f]{64})\.([a-zA-Z0-9_-]+)/) || String(raw).match(/^([0-9a-f]{64})\.([a-zA-Z0-9_-]+)$/)
    if (!m) return flash('Ссылка не распознана')
    const owner = m[1]
    const id = m[2]
    setBusy('Ищу набор…')
    const found = await new Promise((resolve) => {
      let done = false
      const sub = pool.subscribeMany(activeRelays(), { kinds: [1], authors: [owner], '#t': ['mspack:' + id], limit: 5 }, {
        onevent: (ev) => { try { const c = JSON.parse(ev.content); if (c.s?.length && !done) { done = true; try { sub.close() } catch {}; resolve({ ...c, id, owner }) } } catch {} }
      })
      setTimeout(() => { if (!done) { try { sub.close() } catch {}; resolve(null) } }, 5000)
    })
    setBusy('')
    if (!found) return flash('Набор не найден')
    const pack = { id, name: found.n || 'Набор', owner, stickers: found.s.map((x) => ({ path: x.p, k: x.k, size: x.z, mime: x.m })), ts: Date.now() }
    setDb((s) => ({ ...s, stickerPacks: [...(s.stickerPacks || []).filter((p) => p.id !== id), pack] }))
    setPackLinkInput('')
    flash('Набор добавлен: ' + pack.name)
  }

  function removePack(id) {
    setDb((s) => ({ ...s, stickerPacks: (s.stickerPacks || []).filter((p) => p.id !== id) }))
    flash('Набор удалён')
  }

  function sendPackSticker(st) {
    setStickerOpen(false)
    send('', [{ kind: 'sticker', path: st.path, k: st.k, name: 'sticker', mime: st.mime || 'image/jpeg', size: st.size || 0 }])
  }

  function sendDice() {
    setAttachOpen(false)
    const v = 1 + Math.floor(Math.random() * 6)
    sfx('tap')
    send('', [{ kind: 'dice', v }])
  }

  function sendGeo() {
    setAttachOpen(false)
    if (!navigator.geolocation) return flash('Геолокация недоступна')
    setBusy('Определяю местоположение…')
    let best = null
    let watchId = null
    let finished = false
    const done = async () => {
      if (finished) return
      finished = true
      try { if (watchId != null) navigator.geolocation.clearWatch(watchId) } catch {}
      setBusy('')
      if (!best) return flash('Не удалось определить местоположение')
      const lat = Number(best.coords.latitude.toFixed(6))
      const lng = Number(best.coords.longitude.toFixed(6))
      const acc = Math.round(best.coords.accuracy || 0)
      try { await send('', [{ kind: 'geo', lat, lng, acc, name: 'Геопозиция' }]) } catch { flash('Не удалось отправить') }
    }
    const timer = setTimeout(done, 15000)
    try {
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          if (!best || (pos.coords.accuracy || 1e9) < (best.coords.accuracy || 1e9)) best = pos
          if ((pos.coords.accuracy || 1e9) <= 40) { clearTimeout(timer); done() }
        },
        () => {},
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
      )
    } catch {
      navigator.geolocation.getCurrentPosition(
        (pos) => { best = pos; clearTimeout(timer); done() },
        () => { clearTimeout(timer); finished = true; setBusy(''); flash('Не удалось определить местоположение') },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
      )
    }
  }

  function openUser(pubkey, name) {
    const info = peerInfo.get(pubkey) || {}
    const av = (dbRef.current.avatars || {})[pubkey] || info.av || null
    setProfileUser({ pub: pubkey, name: info.name || name || short(pubkey), username: info.username || '', av })
    setModal('user')
  }

  async function onPickGroupAvatar(e) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f || !active) return
    setBusy('Загрузка аватара…')
    try {
      const { blob } = await compressImage(f, 320, 0.8)
      const up = await uploadEncrypted(blob, db.sk)
      storeBlob(up.path, blob)
      setDb((s) => ({ ...s, chats: s.chats.map((c) => (c.id === active.id ? { ...c, avatar: up } : c)) }))
      await sendRaw({ n: db.name || '', u: db.username || '', ts: Date.now(), i: randomId(6), gav: up })
      flash('Аватар обновлён')
    } catch { flash('Не удалось') }
    setBusy('')
  }

  async function ensurePerms() {
    if (!Capacitor.isNativePlatform()) return true
    try { await Perms.request(); return true } catch { return true }
  }

  async function startRec() {
    if (!(await ensurePerms())) return flash('Нужно разрешение на микрофон')
    setAttachOpen(false)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, sampleRate: 48000, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      })
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4') ? 'audio/mp4' : ''
      const chunks = []
      let started = Date.now()
      let cancelled = false
      let transcript = ''
      let recog = null
      try {
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition
        if (SR && dbRef.current.transcribe !== false) {
          recog = new SR()
          recog.lang = 'ru-RU'
          recog.continuous = true
          recog.interimResults = true
          recog.onresult = (e) => {
            let s = ''
            for (let i = e.resultIndex; i < e.results.length; i++) {
              if (e.results[i].isFinal) s += e.results[i][0].transcript
            }
            if (s.trim()) transcript += (transcript ? ' ' : '') + s.trim()
          }
          recog.onerror = () => {}
          try { recog.start() } catch {}
        }
      } catch {}

      let wv = []
      let ac = null
      let wvTimer = null
      try {
        ac = new (window.AudioContext || window.webkitAudioContext)()
        const src = ac.createMediaStreamSource(stream)
        const analyser = ac.createAnalyser()
        analyser.fftSize = 256
        src.connect(analyser)
        const buf = new Uint8Array(analyser.fftSize)
        wvTimer = setInterval(() => {
          analyser.getByteTimeDomainData(buf)
          let sum = 0
          for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v }
          wv.push(Math.sqrt(sum / buf.length))
        }, 100)
      } catch {}

      const mr = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 128000 } : { audioBitsPerSecond: 128000 })

      mr.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop())
        clearInterval(wvTimer)
        try { ac && ac.close() } catch {}
        try { recog && recog.stop() } catch {}
        clearInterval(recRef.current?.timer)
        setRecording(false)
        setRecSec(0)
        if (cancelled) return
        const blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' })
        const dur = Math.round((Date.now() - started) / 1000)
        if (blob.size < 800) { flash('Слишком коротко'); return }
        const mx = Math.max(0.02, ...wv)
        const bars = wv.filter((_, i) => i % 2 === 0).slice(0, 40).map((v) => Math.max(0.08, Math.min(1, v / mx)))
        await addPending('voice', blob, { dur, wv: bars, tr: transcript.trim() || undefined, name: `Голосовое ${mmss(dur)}`, autoSend: true })
      }
      // Small settle so the mic-activation click is not captured at the very start.
      await new Promise((r) => setTimeout(r, 220))
      started = Date.now()
      mr.start(250)
      recRef.current = { mr, started, cancel: () => { cancelled = true } }
      if (stopRecReqRef.current) {
        stopRecReqRef.current = false
        setTimeout(() => { try { if (mr.state === 'recording') mr.stop() } catch {} }, 260)
      }
      setRecording(true)
      setRecSec(0)
      recRef.current.timer = setInterval(() => setRecSec(Math.floor((Date.now() - started) / 1000)), 400)
    } catch {
      flash('Нет доступа к микрофону')
    }
  }

  function stopRec() {
    setRecLocked(false); recLockedRef.current = false
    const r = recRef.current
    if (r && r.mr && r.mr.state === 'recording') {
      // Flush the buffer and let the recorder capture the trailing audio so the end is not cut off.
      try { r.mr.requestData() } catch {}
      setTimeout(() => { try { if (r.mr.state === 'recording') r.mr.stop() } catch {} }, 260)
    } else {
      stopRecReqRef.current = true
    }
  }
  function cancelRec() {
    setRecLocked(false); recLockedRef.current = false
    if (recRef.current) recRef.current.cancel()
    const r = recRef.current
    if (r && r.mr && r.mr.state === 'recording') r.mr.stop()
  }

  function onWinRecMove(ev) { onRecMove(ev) }
  function detachRecWindow() {
    window.removeEventListener('pointermove', onWinRecMove)
    window.removeEventListener('pointerup', onWinRecUp)
    window.removeEventListener('pointercancel', onWinRecUp)
  }
  function onWinRecUp(ev) {
    if (ev && recPointerIdRef.current != null && ev.pointerId !== recPointerIdRef.current) return
    detachRecWindow()
    onRecUp()
  }

  function onRecDown(e) {
    recWasHoldRef.current = false
    recSwallowRef.current = false
    recHoldActiveRef.current = true
    recStartYRef.current = e.clientY
    recPointerIdRef.current = e.pointerId
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch {}
    window.addEventListener('pointermove', onWinRecMove)
    window.addEventListener('pointerup', onWinRecUp)
    window.addEventListener('pointercancel', onWinRecUp)
    clearTimeout(recHoldRef.current)
    recHoldRef.current = setTimeout(() => {
      recWasHoldRef.current = true
      try { navigator.vibrate?.(18) } catch {}
      if (recModeRef.current === 'voice') startRec()
      else startVnote()
    }, 140)
  }
  function onRecMove(ev) {
    if (recPointerIdRef.current == null || (ev && typeof ev.pointerId === 'number' && ev.pointerId !== recPointerIdRef.current)) return
    if (!recHoldActiveRef.current || recLockedRef.current) return
    const y = ev && typeof ev.clientY === 'number' ? ev.clientY : null
    if (y == null) return
    if (recStartYRef.current - y > 40) {
      recLockedRef.current = true
      recLockedAtRef.current = Date.now()
      setRecLocked(true)
      try { navigator.vibrate?.(16) } catch {}
    }
  }
  function onRecUp() {
    recHoldActiveRef.current = false
    clearTimeout(recHoldRef.current)
    recHoldRef.current = null
    if (!recWasHoldRef.current) return
    recWasHoldRef.current = false
    recSwallowRef.current = true
    if (recLockedRef.current) { return }
    if (recModeRef.current === 'voice') stopRec()
    else stopVnote()
  }
  function onRecTap() {
    if (recSwallowRef.current) { recSwallowRef.current = false; return }
    const next = recModeRef.current === 'voice' ? 'video' : 'voice'
    recModeRef.current = next
    setRecMode(next)
    sfx('tap')
    flash(next === 'voice' ? 'Режим: голосовое сообщение' : 'Режим: видео-кружок')
  }

  function sfx(kind) {
    try {
      if (dbRef.current.sound === false) return
      const ac = audioCtxRef.current || (audioCtxRef.current = new (window.AudioContext || window.webkitAudioContext)())
      if (ac.state === 'suspended') ac.resume().catch(() => {})
      const t = ac.currentTime
      const tone = (type, from, to, dur, vol, delay = 0) => {
        const o = ac.createOscillator(); const g = ac.createGain(); const f = ac.createBiquadFilter()
        f.type = 'lowpass'; f.frequency.value = 3400
        o.type = type
        const t0 = t + delay
        o.frequency.setValueAtTime(from, t0)
        if (to !== from) o.frequency.exponentialRampToValueAtTime(to, t0 + dur)
        g.gain.setValueAtTime(0.0001, t0)
        g.gain.exponentialRampToValueAtTime(vol, t0 + 0.022)
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
        o.connect(f); f.connect(g); g.connect(ac.destination); o.start(t0); o.stop(t0 + dur + 0.03)
      }
      if (kind === 'send') { tone('sine', 680, 1020, 0.13, 0.05); tone('sine', 1020, 1380, 0.1, 0.032, 0.075) }
      else if (kind === 'recv') { tone('sine', 880, 660, 0.15, 0.055); tone('sine', 660, 900, 0.12, 0.038, 0.085) }
      else if (kind === 'rec') tone('sine', 520, 800, 0.11, 0.04)
      else if (kind === 'tap') tone('sine', 1900, 1500, 0.04, 0.018)
      else if (kind === 'ring') { tone('sine', 700, 880, 0.42, 0.06); tone('sine', 700, 880, 0.42, 0.06, 0.62) }
      else if (kind === 'open') tone('sine', 560, 860, 0.1, 0.035)
      else if (kind === 'close') tone('sine', 660, 430, 0.1, 0.03)
      else if (kind === 'react') { tone('triangle', 1100, 1650, 0.09, 0.042); tone('sine', 1650, 2100, 0.07, 0.025, 0.06) }
      else if (kind === 'shutter') { tone('sine', 2100, 2100, 0.028, 0.026); tone('sine', 1300, 1300, 0.036, 0.022, 0.055) }
      else if (kind === 'connect') { tone('sine', 640, 960, 0.14, 0.05); tone('sine', 960, 1280, 0.12, 0.035, 0.09) }
      else if (kind === 'end') { tone('sine', 760, 460, 0.18, 0.05); tone('sine', 560, 340, 0.2, 0.04, 0.16) }
      else if (kind === 'error') tone('triangle', 360, 250, 0.2, 0.04)
      else if (kind === 'pop') tone('sine', 1050, 780, 0.08, 0.035)
      // chess
      else if (kind === 'chess-move') { tone('triangle', 430, 300, 0.05, 0.05); tone('sine', 260, 200, 0.04, 0.02, 0.012) }
      else if (kind === 'chess-capture') { tone('triangle', 300, 170, 0.07, 0.075); tone('square', 170, 110, 0.05, 0.03, 0.02) }
      else if (kind === 'chess-check') { tone('sine', 900, 1150, 0.09, 0.05); tone('sine', 1180, 1500, 0.1, 0.04, 0.09) }
      else if (kind === 'chess-win') { tone('sine', 660, 660, 0.13, 0.05); tone('sine', 880, 880, 0.13, 0.05, 0.13); tone('sine', 1180, 1180, 0.26, 0.055, 0.26) }
      else if (kind === 'chess-lose') { tone('sine', 560, 430, 0.2, 0.05); tone('sine', 430, 300, 0.28, 0.045, 0.18) }
      else if (kind === 'chess-draw') { tone('sine', 520, 520, 0.16, 0.045); tone('sine', 520, 520, 0.2, 0.04, 0.2) }
    } catch {}
  }

  function stopRing() {
    if (ringTimerRef.current) { clearInterval(ringTimerRef.current); ringTimerRef.current = null }
  }
  function startRing(mode) {
    try {
      stopRing()
      if (dbRef.current.sound === false) return
      const ac = audioCtxRef.current || (audioCtxRef.current = new (window.AudioContext || window.webkitAudioContext)())
      if (ac.state === 'suspended') ac.resume().catch(() => {})
      const note = (freq, delay, dur, vol) => {
        const o = ac.createOscillator(); const g = ac.createGain()
        const t0 = ac.currentTime + delay
        o.type = 'sine'; o.frequency.value = freq
        g.gain.setValueAtTime(0.0001, t0)
        g.gain.exponentialRampToValueAtTime(vol, t0 + 0.03)
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
        o.connect(g); g.connect(ac.destination); o.start(t0); o.stop(t0 + dur + 0.05)
      }
      const play = () => {
        if (mode === 'incoming') {
          note(659, 0, 0.22, 0.09); note(784, 0.22, 0.22, 0.09); note(988, 0.44, 0.22, 0.09); note(1319, 0.66, 0.5, 0.1)
        } else {
          note(440, 0, 0.35, 0.05); note(480, 0.45, 0.35, 0.05)
        }
      }
      play()
      ringTimerRef.current = setInterval(play, mode === 'incoming' ? 1600 : 3000)
    } catch {}
  }

  function renameChat() {
    const name = chatName.trim()
    if (!name || !active) return    setDb((s) => ({ ...s, chats: s.chats.map((c) => (c.id === active.id ? { ...c, name } : c)) }))
    setChatName('')
    flash('Название обновлено')
  }

  function leaveChat() {
    if (!active) return
    if (!confirm('Удалить чат с этого устройства? Сообщения останутся у других участников.')) return
    setDb((s) => {
      const msgs = Object.fromEntries(Object.entries(s.msgs).filter(([, m]) => m.chatId !== active.id))
      return { ...s, chats: s.chats.filter((c) => c.id !== active.id), msgs }
    })
    setActiveId(null); setView('list'); setModal(null)
  }

  function saveName() {
    const n = nameInput.trim()
    if (!n) return flash('Введи имя')
    setDb((s) => ({ ...s, name: n }))
    setNameInput('')
    flash('Имя сохранено')
  }

  function logout() {
    if (!confirm('Выйти и удалить данные на этом устройстве? Без ключа доступ не восстановить.')) return
    try { unsubscribePush(db.sk).catch(() => {}) } catch {}
    try {
      const target = WORKER + '/sessions/remove'
      fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: nip98Header(target, 'POST', db.sk) },
        body: JSON.stringify({ id: getDeviceId() })
      }).catch(() => {})
    } catch {}
    clear()
    try { localStorage.removeItem('ms.acckey') } catch {}
    accountKeyRef.current = null
    accountSaltRef.current = ''
    setDb({ sk: null, name: '', username: '', login: '', email: '', chats: [], msgs: {}, outbox: [], unread: {}, hidden: [], games: {}, ratings: {}, avatars: {}, avatar: null, drafts: {} })
    setView('list'); setActiveId(null); setModal(null)
  }

  // All derived chat data is memoized: typing in the composer (draft state) no
  // longer rescans the whole message store on every keystroke.
  const msgsList = useMemo(() => Object.values(db.msgs), [db.msgs])
  const hidden = useMemo(() => new Set(db.hidden || []), [db.hidden])
  const blockedSet = useMemo(() => new Set(db.blocked || []), [db.blocked])
  const chatMsgs = useMemo(() => msgsList.filter((m) => m.chatId === activeId), [msgsList, activeId])

  const activeDerived = useMemo(() => {
    const deleted = new Set()
    const edits = {}
    const pinEvents = []
    for (const m of chatMsgs) {
      if (m.del) deleted.add(m.del)
      if (m.ed) {
        if (!edits[m.ed] || (m.at || 0) >= edits[m.ed].at) edits[m.ed] = { x: m.x, at: m.at || 0 }
      }
      if (m.pin !== undefined) pinEvents.push(m)
    }
    const pinnedId = pinEvents.sort((a, b) => (b.at || 0) - (a.at || 0))[0]?.pin || ''
    const messages = chatMsgs
      .filter((m) => !isControl(m) && !deleted.has(m.id) && !hidden.has(m.id) && !blockedSet.has(m.pub))
      .map((m) => (edits[m.id] ? { ...m, x: edits[m.id].x, edited: true } : m))
      .sort((a, b) => (a.at || 0) - (b.at || 0))
    const pinnedMsg = messages.find((m) => m.id === pinnedId) || null
    const reactions = {}
    const latest = {}
    for (const m of chatMsgs) {
      if (!m.re || typeof m.e !== 'string') continue
      const key = m.re + '|' + m.pub
      if (!latest[key] || (m.at || 0) >= latest[key].at) latest[key] = { e: m.e, at: m.at || 0 }
    }
    for (const [key, v] of Object.entries(latest)) {
      if (!v.e) continue
      const [target, p] = key.split('|')
      reactions[target] = reactions[target] || {}
      const cur = reactions[target][v.e] || { count: 0, mine: false }
      cur.count++
      if (p === pub) cur.mine = true
      reactions[target][v.e] = cur
    }
    const memberMap = new Map()
    for (const m of messages) if (m.pub) memberMap.set(m.pub, m.n || (m.pub === pub ? db.name : short(m.pub)))
    if (pub) memberMap.set(pub, db.name || 'Я')
    let maxReadIdx = -1
    for (const m of chatMsgs) {
      if (!m.rd || m.pub === pub || !m.rdm) continue
      const idx = messages.findIndex((x) => x.id === m.rdm)
      if (idx > maxReadIdx) maxReadIdx = idx
    }
    return { messages, pinnedMsg, reactions, memberMap, members: [...memberMap.entries()], maxReadIdx }
  }, [chatMsgs, hidden, blockedSet, pub, db.name])
  const { messages, pinnedMsg, reactions, memberMap, members, maxReadIdx } = activeDerived

  // Animate only messages that arrive while the chat is open, not the whole history on open.
  if (lastActiveRef.current !== activeId) { lastActiveRef.current = activeId; openedAtRef.current = Date.now() }

  const typers = Object.entries(typing).filter(([p, v]) => p !== pub && v.until > Date.now())
  const peerOnline = !!(isDm(active) && presence[active.peer] && Date.now() - presence[active.peer] < 45000)
  const lastSeenTs = isDm(active) ? Math.max(presence[active.peer] || 0, (db.lastSeen || {})[active.peer] || 0) : 0

  const contacts = useMemo(() => {
    const m = new Map()
    for (const c of db.chats) if (c.type === 'dm' && c.peer) m.set(c.peer, c.name)
    for (const x of msgsList) if (x.pub && x.pub !== pub && !x.re && x.n) m.set(x.pub, x.n)
    return [...m.entries()]
  }, [db.chats, msgsList, pub])

  const storyGroups = useMemo(() => {
    const map = new Map()
    const now = Date.now()
    for (const s of db.stories || []) {
      if (!s || !s.id || !s.pub || now - (s.at || 0) > STORY_TTL) continue
      let g = map.get(s.pub)
      if (!g) {
        g = { pub: s.pub, name: s.pub === pub ? 'Моя история' : (s.n || short(s.pub)), av: (db.avatars || {})[s.pub] || s.av || null, items: [] }
        map.set(s.pub, g)
      }
      if (!g.av) g.av = (db.avatars || {})[s.pub] || s.av || null
      g.items.push(s)
    }
    const arr = [...map.values()]
    for (const g of arr) {
      g.items.sort((a, b) => (a.at || 0) - (b.at || 0))
      g.unseen = g.items.some((s) => !(db.storySeen || {})[s.id])
    }
    arr.sort((a, b) => {
      if (a.pub === pub) return -1
      if (b.pub === pub) return 1
      if (a.unseen !== b.unseen) return a.unseen ? -1 : 1
      return (b.items[b.items.length - 1].at || 0) - (a.items[a.items.length - 1].at || 0)
    })
    return arr
  }, [db.stories, db.avatars, db.storySeen, pub])
  const storyGroup = storyView ? storyGroups.find((g) => g.pub === storyView.pub) || null : null

  // Chat list ordering + last message per chat, computed in a single pass.
  const chatList = useMemo(() => {
    const hiddenIds = new Set(db.hidden || [])
    const del = new Set()
    for (const m of msgsList) if (m.del) del.add(m.del)
    const lastByChat = new Map()
    const avPubByChat = new Map()
    for (const m of msgsList) {
      if (!m.chatId) continue
      if (isControl(m) || del.has(m.id) || hiddenIds.has(m.id)) continue
      const cur = lastByChat.get(m.chatId)
      if (!cur || (m.at || 0) >= (cur.at || 0)) lastByChat.set(m.chatId, m)
      if (m.pub && m.pub !== pub) avPubByChat.set(m.chatId, m.pub)
    }
    const base = (a, b) => ((lastByChat.get(b.id)?.at || b.ts || 0) - (lastByChat.get(a.id)?.at || a.ts || 0))
    const activeChats = db.chats.filter((c) => !c.archived).sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || base(a, b))
    const archivedChats = db.chats.filter((c) => c.archived).sort(base)
    return { lastByChat, avPubByChat, sortedChats: activeChats, archivedChats }
  }, [msgsList, db.chats, db.hidden, pub])
  const { lastByChat, avPubByChat, sortedChats, archivedChats } = chatList

  const filteredChats = useMemo(() => {
    const q = listQuery.trim().toLowerCase()
    if (!q) return sortedChats
    return sortedChats.filter((c) => String(c.name || '').toLowerCase().includes(q))
  }, [sortedChats, listQuery])

  // Full-store message search was rescanned on every render (presence ticks,
  // drafts, etc.). Keep it to genuine query/store changes instead.
  const searchFound = useMemo(() => {
    const q = listQuery.trim().toLowerCase()
    if (q.length <= 1) return []
    const all = Object.values(db.msgs)
    const deletedIds = new Set()
    const editsMap = {}
    for (const m of all) {
      if (m.del) deletedIds.add(m.del)
      if (m.ed && (!editsMap[m.ed] || (m.at || 0) >= editsMap[m.ed].at)) editsMap[m.ed] = { x: m.x, at: m.at || 0 }
    }
    const hiddenIds = new Set(db.hidden || [])
    return all
      .filter((m) => !m.re && !m.del && !m.ed && !m.pin && !m.ty && !m.rd && !m.gav && !deletedIds.has(m.id) && !hiddenIds.has(m.id))
      .map((m) => (editsMap[m.id] ? { ...m, x: editsMap[m.id].x } : m))
      .filter((m) => (m.x || '').toLowerCase().includes(q))
      .sort((a, b) => (b.at || 0) - (a.at || 0))
      .slice(0, 30)
  }, [db.msgs, db.hidden, listQuery])

  const peerInfo = useMemo(() => {
    const m = new Map()
    for (const x of msgsList) {
      if (!x.pub || x.pub === pub) continue
      const prev = m.get(x.pub) || {}
      m.set(x.pub, { name: x.n || prev.name || short(x.pub), username: x.u || prev.username || '', av: x.av || prev.av || null })
    }
    return m
  }, [msgsList, pub])

  // Avatars for people who set one before this chat existed. Older builds only
  // learned an avatar from a live message, so an existing chat could show
  // initials forever. Ask the public directory (kind 1, #t msuser:name) once
  // per peer and keep the newest avatar.
  const avatarTriedRef = useRef(new Set())
  useEffect(() => {
    if (!pub || !db.sk) return
    const avatars = dbRef.current.avatars || {}
    const byUser = new Map()
    for (const x of Object.values(dbRef.current.msgs)) {
      if (!x.pub || x.pub === pub || !x.u) continue
      if ((avatars[x.pub] || {}).path) continue
      const u = String(x.u).toLowerCase()
      if (!/^[a-z0-9_]{3,20}$/.test(u)) continue
      if (avatarTriedRef.current.has(x.pub) || byUser.has(u)) continue
      byUser.set(u, x.pub)
      if (byUser.size >= 20) break
    }
    if (!byUser.size) return
    const newest = new Map()
    let sub = null
    try {
      sub = pool.subscribeMany(activeRelays(), {
        kinds: [1],
        '#t': [...byUser.keys()].map((u) => 'msuser:' + u),
        limit: 300
      }, {
        onevent: (e) => {
          try {
            const c = JSON.parse(e.content || '{}')
            const av = c.av
            if (!av || !av.path) return
            const p = byUser.get(String(c.u || '').toLowerCase())
            if (!p || p !== e.pubkey) return
            if ((newest.get(p) || 0) > e.created_at) return
            newest.set(p, e.created_at)
            avatarTriedRef.current.add(p)
            setDb((s) => {
              const cur = (s.avatars || {})[p]
              if (cur && cur.path === av.path) return s
              return {
                ...s,
                avatars: { ...(s.avatars || {}), [p]: av },
                chats: s.chats.map((ch) => (ch.type === 'dm' && ch.peer === p ? { ...ch, avatar: av } : ch))
              }
            })
          } catch {}
        }
      })
    } catch {}
    const t = setTimeout(() => { try { if (sub) sub.close() } catch {} }, 7000)
    return () => { clearTimeout(t); try { if (sub) sub.close() } catch {} }
  }, [chatsKey, pub, db.sk])

  const games = useMemo(() => Object.values(db.games || {}), [db.games])
  const listGames = games.filter((g) => (g.type || 'chess') === gameKind)
  const gameInvites = listGames.filter((g) => g.status === 'invited')
  const gameActive = listGames.filter((g) => g.status === 'active').sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  const gamePending = listGames.filter((g) => g.status === 'pending')
  const gameFinished = listGames.filter((g) => g.status === 'finished').sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 10)
  const gamesUnseen = games.filter((g) => g.seen === false && (g.status === 'invited' || g.status === 'active')).length
  const openGame = chessId ? (db.games || {})[chessId] : null
  const gameTurn = (g) => ((g.moves || []).length % 2 === 0 ? 'w' : 'b')
  const kindTitle = (g) => (g.type === 'ttt' ? 'крестики-нолики' : g.type === 'words' ? 'Слова' : 'шахматы')
  const myTurnOf = (g) => {
    if (g.status !== 'active') return false
    if (g.type === 'ttt') return g.turn === g.color
    if (g.type === 'words') return g.turn === pub
    return gameTurn(g) === g.color
  }
  const resultForGame = (g) => {
    if (g.result === 'declined') return { t: 'отклонено', cls: 'muted' }
    if (g.type === 'ttt') return g.result === 'draw' ? { t: 'ничья', cls: 'draw' } : (g.result === g.color ? { t: 'победа', cls: 'win' } : { t: 'поражение', cls: 'loss' })
    if (g.type === 'words') return { t: 'завершена', cls: 'draw' }
    return resultFor(g)
  }
  const gameStats = (() => {
    let w = 0, l = 0, d = 0
    for (const g of games) {
      if (g.status !== 'finished' || g.result === 'declined') continue
      if (g.result === '1/2-1/2') { d++; continue }
      const won = (g.color === 'w' && g.result === '1-0') || (g.color === 'b' && g.result === '0-1')
      if (won) w++; else l++
    }
    return { w, l, d }
  })()
  const resultFor = (g) => {
    if (g.result === 'declined') return { t: 'отклонено', cls: 'muted' }
    if (g.result === '1/2-1/2') return { t: 'ничья', cls: 'draw' }
    const won = (g.color === 'w' && g.result === '1-0') || (g.color === 'b' && g.result === '0-1')
    return won ? { t: 'победа', cls: 'win' } : { t: 'поражение', cls: 'loss' }
  }
  const myRating = (db.ratings || {})[pub] || 1200
  const ratingOf = (g) => g.oppRating || (db.ratings || {})[g.peer] || 1200
  const reasonText = (r) => r === 'stalemate' ? 'пат' : r === 'repetition' ? 'повторение' : r === 'fifty' ? '50 ходов' : r === 'material' ? 'недостаточно фигур' : r === 'agreement' ? 'по согласию' : r === 'resign' ? 'сдача' : r === 'mate' ? 'мат' : ''

  const ratingRows = (() => {
    const m = new Map()
    if (pub) m.set(pub, db.name || 'Я')
    for (const [p, n] of contacts) if (!m.has(p)) m.set(p, n)
    for (const p of Object.keys(db.ratings || {})) if (!m.has(p)) m.set(p, short(p))
    return [...m.entries()]
  })()
  function saveCreatorRatings() {
    setDb((s) => {
      const r = { ...(s.ratings || {}) }
      for (const [p, v] of Object.entries(ratingEdits)) {
        const n = parseInt(v, 10)
        if (Number.isFinite(n)) r[p] = Math.max(100, Math.min(3500, n))
      }
      return { ...s, ratings: r }
    })
    setRatingEdits({})
    setModal(null)
    flash('Рейтинги обновлены')
  }

  const renderChat = (c) => {
    const last = lastByChat.get(c.id)
    const u = (db.unread || {})[c.id] || 0
    const draftText = ((db.drafts || {})[c.id] || {}).t
    return (
      <button
        key={c.id}
        className={`chat-row ${u ? 'has-unread' : ''}`}
        onContextMenu={(e) => { e.preventDefault(); setSheetChat(c) }}
        onTouchStart={() => { suppressClickRef.current = false; clearTimeout(lpRef.current); lpRef.current = setTimeout(() => { suppressClickRef.current = true; setSheetChat(c); navigator.vibrate?.(12) }, 450) }}
        onTouchEnd={() => clearTimeout(lpRef.current)}
        onTouchMove={() => clearTimeout(lpRef.current)}
        onClick={() => { if (suppressClickRef.current) { suppressClickRef.current = false; return } openChat(c.id) }}
      >
        <Avatar av={isDm(c) ? (db.avatars[c.peer] || c.avatar) : (c.avatar || db.avatars[avPubByChat.get(c.id)])} name={c.name} sk={db.sk} />
        <div className="chat-meta">
          <div className="chat-name">
            {c.pinned ? <Icon name="pin" size={13} className="pin-mini" /> : null}{c.name}
            {isDm(c) ? <span className="tag">личный</span> : c.type === 'channel' ? <span className="tag">канал</span> : c.type === 'saved' ? <span className="tag">избранное</span> : null}
            {c.muted ? <span className="tag"><Icon name="bell-off" size={12} /></span> : null}
          </div>
          <div className="chat-preview">
            {db.chatPreview === false ? (u ? 'Новые сообщения' : '\u00A0')
              : draftText ? <span className="draft">Черновик: {draftText}</span>
              : last ? <>{last.pub === pub ? 'Вы: ' : (!isDm(c) && last.n ? last.n + ': ' : '')}{last.x || (last.a?.length ? <><Icon name="attach" size={12} /> Вложение</> : last.st || '')}</>
                : 'Нет сообщений'}
          </div>
        </div>
        <div className="chat-side">
          <div className="chat-time">{last ? fmtListTime(last.at) : ''}</div>
          {u > 0 && <span className="badge">{u}</span>}
        </div>
      </button>
    )
  }

  if (!pub) {
    return (
      <>
        <div className="auth">
        <div className="logo"><Icon name="chat" size={40} /></div>
        <h1>CornGram</h1>
        <p className="muted center">Приватный чат для своих.<br />Сообщения шифруются на устройстве.</p>
        {authMode === 'create' ? (
          <>
            <input className="field" placeholder="Твоё имя" value={nameInput} onChange={(e) => setNameInput(e.target.value)} maxLength={32} />
            <input className="field" placeholder="@username" value={unameInput} onChange={(e) => setUnameInput(e.target.value)} maxLength={21} />
            <p className="muted small">Юзернейм — чтобы тебя могли найти по @имени. Латиница, цифры, _</p>
            <button className="btn wide" onClick={createAccount}>Создать аккаунт</button>
            <button className="link" onClick={() => setAuthMode('login')}>У меня уже есть ключ</button>
            <button className="link" onClick={() => setAuthMode('account')}>Войти по логину и паролю</button>
          </>
        ) : authMode === 'login' ? (
          <>
            <textarea className="field mono" rows={3} placeholder="nsec1..." value={nsecInput} onChange={(e) => setNsecInput(e.target.value)} />
            <button className="btn wide" onClick={loginWithKey}>Войти по ключу</button>
            <button className="link" onClick={() => { setAuthMode('account'); setAccountMode('register') }}>Создать новый аккаунт</button>
            <button className="link" onClick={() => setAuthMode('account')}>Войти по логину и паролю</button>
          </>
        ) : authMode === 'recover' ? (
          <>
            <input className="field" placeholder="Логин" value={loginInput} onChange={(e) => setLoginInput(e.target.value)} autoCapitalize="none" />
            <input className="field" type="password" placeholder="Новый пароль (минимум 8 символов)" value={newPass} onChange={(e) => setNewPass(e.target.value)} />
            {!resetSent ? (
              <button className="btn wide" onClick={requestResetCode}>Сбросить через код в Telegram</button>
            ) : (
              <>
                <input className="field mono" placeholder="Код из Telegram (6 цифр)" value={resetCode} onChange={(e) => setResetCode(e.target.value)} inputMode="numeric" maxLength={6} />
                <button className="btn wide" onClick={confirmResetCode}>Подтвердить код и задать пароль</button>
                <button className="link" onClick={() => { setResetSent(false); setResetCode('') }}>Отмена</button>
              </>
            )}
            <p className="muted small center">— или по коду восстановления —</p>
            <input className="field mono" placeholder="Код восстановления" value={recCodeInput} onChange={(e) => setRecCodeInput(e.target.value)} />
            <button className="btn ghost wide" onClick={() => recoverAccount()}>Восстановить по коду восстановления</button>
            <button className="link" onClick={() => { setAuthMode('account'); setResetSent(false); setResetCode('') }}>Назад ко входу</button>
            <p className="muted small">Код в Telegram придёт в бот, если аккаунт привязан. Код восстановления показывался при регистрации.</p>
          </>
        ) : (
          <>
            <input className="field" placeholder="Логин" value={loginInput} onChange={(e) => setLoginInput(e.target.value)} autoCapitalize="none" autoCorrect="off" />
            <input className="field" type="password" placeholder="Пароль (минимум 8 символов)" value={passInput} onChange={(e) => setPassInput(e.target.value)} />
            {accountMode === 'register' && (
              <>
                <input className="field" type="email" placeholder="Почта для кода при входе (необязательно)" value={emailInput} onChange={(e) => setEmailInput(e.target.value)} />
                <input className="field" placeholder="Твоё имя" value={nameInput} onChange={(e) => setNameInput(e.target.value)} maxLength={32} />
                <input className="field" placeholder="@username" value={unameInput} onChange={(e) => setUnameInput(e.target.value)} maxLength={21} />
              </>
            )}
            <button className="btn wide" onClick={accountMode === 'register' ? accountRegister : accountLogin}>
              {accountMode === 'register' ? 'Создать аккаунт' : 'Войти'}
            </button>
            <button className="link" onClick={() => setAccountMode(accountMode === 'register' ? 'login' : 'register')}>
              {accountMode === 'register' ? 'У меня уже есть аккаунт' : 'Создать новый аккаунт'}
            </button>
            <button className="link" onClick={() => setAuthMode('login')}>У меня есть ключ доступа</button>
            {accountMode === 'login' && <button className="link" onClick={() => setAuthMode('recover')}>Забыли пароль?</button>}
            {accountMode === 'login' && <button className="link" onClick={checkServerLink}>Проверить связь с сервером</button>}
            <p className="muted small">Один аккаунт на всех устройствах: логин и пароль восстанавливают ключ и чаты. Пароль не хранится — восстановить его нельзя.</p>
            <p className="muted small">Аккаунт создаётся один раз: нажми «Создать новый аккаунт», заполни имя и @username.</p>
          </>
        )}
        <div className="foot muted small">Сообщения шифруются на устройстве. Аккаунт восстанавливается по паролю или коду.</div>
        </div>
        {busy && <div className="busy"><span className="spinner" /> {busy}</div>}
        {toast && <div className="toast">{toast}</div>}
        {modal === 'otp' && (
          <div className="overlay" onClick={(e) => { if (e.target === e.currentTarget) setModal(null) }}>
            <div className="sheet">
              <h3>Код из письма</h3>
              <p className="muted small">Отправили код на {otpHint}. Действует 10 минут. Это устройство запомним на 30 дней.</p>
              <input className="field mono" placeholder="6 цифр" inputMode="numeric" maxLength={6} value={otpCode} onChange={(e) => setOtpCode(e.target.value)} />
              <button className="btn wide" onClick={verifyOtp}>Войти</button>
              <button className="link" onClick={resendOtp}>Отправить код ещё раз</button>
              <button className="link" onClick={() => { setModal(null); setBusy('') }}>Отмена</button>
            </div>
          </div>
        )}
      </>
    )
  }

  msgApiRef.current = {
    react, burstHeart, retryMsg, openStoryRef, sfx, setSheet, setReplyTo,
    setHighlightId, setViewer, setVnZoom
  }

  return (
    <div className={`app ${db.animations === false ? 'no-anim' : ''} ${db.wallpaper === false ? 'no-wallpaper' : ''} ${tab === 'watch' ? 'watch-tab' : ''}`}>
      {!netOnline && <div className="offline-bar">Нет сети — сообщения отправятся, когда связь вернётся</div>}
      {view === 'list' && (
        <>
          <header className="top">
            <div className="brand"><span className="dot" data-on={online ? '1' : ''} /> CornGram</div>
            <div className="top-actions">
              <button className="icon" onClick={() => { setSettingsPage(null); setModal('settings') }} title="Настройки"><Icon name="settings" size={21} /></button>
              <button className="avatar-btn" onClick={() => { setNameInput(db.name); setUnameInput(db.username || ''); setShowKey(false); setModal('profile') }}><Avatar av={db.avatar} name={db.name} size={38} sk={db.sk} /></button>
            </div>
          </header>

          {tab === 'chats' ? (
          <>
          <main className="list">
            {!db.username && (
              <div className="banner" onClick={() => { setNameInput(db.name); setUnameInput(''); setShowKey(false); setModal('profile') }}>
                Придумай @username — чтобы друзья могли найти тебя и написать.
              </div>
            )}
            {updateInfo && (
              <div className="banner update-banner">
                <button className="update-banner-main" onClick={updateApp}>
                  <Icon name="arrow-down" size={18} /> Доступно обновление мессенджера — нажми, чтобы скачать
                </button>
                <button className="update-banner-x" onClick={dismissUpdate} aria-label="Скрыть баннер обновления" title="Скрыть до следующего обновления">
                  <Icon name="close" size={16} />
                </button>
              </div>
            )}
            {!db.hideNy && <NewYearBanner onClose={() => setDb((s) => ({ ...s, hideNy: true }))} />}
            <StoryBar
              groups={storyGroups}
              myPub={pub}
              myName={db.name || 'Я'}
              myAv={db.avatar}
              sk={db.sk}
              seen={db.storySeen || {}}
              onOpen={(p, id) => setStoryView({ pub: p, id })}
              onAdd={openStoryCompose}
            />
            {db.chats.length === 0 && (
              <div className="empty">
                <div className="empty-icon"><Icon name="chat" size={38} /></div>
                <h2>Пока нет чатов</h2>
                <p className="muted">Найди человека по @username или создай группу.</p>
                <div className="row-buttons">
                  <button className="btn" onClick={() => setModal('find')}>Написать</button>
                  <button className="btn ghost" onClick={() => setModal('create')}>Создать группу</button>
                  <button className="btn ghost" onClick={openSaved}>Избранное</button>
                </div>
              </div>
            )}

            {db.chats.length > 0 && (
              <>
                <div className="section-title">Чаты</div>
                <input className="field list-search" placeholder="Поиск чатов" value={listQuery} onChange={(e) => setListQuery(e.target.value)} />
                {filteredChats.map(renderChat)}

                {archivedChats.length > 0 && (
                  <>
                    <button className="link archive-toggle" onClick={() => setArchiveOpen((v) => !v)}>Архив ({archivedChats.length}) {archiveOpen ? '▲' : '▼'}</button>
                    {archiveOpen && archivedChats.map(renderChat)}
                  </>
                )}

                {searchFound.length > 0 && (
                  <>
                    <div className="section-title">Сообщения</div>
                    {searchFound.map((m) => {
                      const c = db.chats.find((x) => x.id === m.chatId)
                      return (
                        <button key={m.id} className="search-item" onClick={() => { openChat(m.chatId); setTimeout(() => document.getElementById('m-' + m.id)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 400) }}>
                          <div className="muted small">{c ? c.name : 'чат'} · {m.n || ''}</div>
                          <div>{m.x}</div>
                        </button>
                      )
                    })}
                  </>
                )}
              </>
            )}
          </main>

          <div className="fab-row">
            <button className="fab" onClick={() => setModal('new')} title="Новое"><Icon name="plus" size={26} stroke={2.2} /></button>
          </div>
          </>
          ) : tab === 'schedule' ? (
            <Schedule group={db.scheduleGroup || SCHED_DEFAULT_GROUP} onPick={(g) => setDb((s) => ({ ...s, scheduleGroup: g }))} />
          ) : tab === 'games' ? (
            gameKind === 'sudoku' ? (
              <Sudoku onClose={() => setGameKind('chess')} />
            ) : (
            <main className="list">
              <div className="section-title">Игры</div>
              <div className="game-switch">
                {[['chess', 'Шахматы'], ['ttt', 'Крестики-нолики'], ['words', 'Слова'], ['sudoku', 'Судоку']].map(([k, l]) => (
                  <button key={k} className={'chip' + (gameKind === k ? ' active' : '')} onClick={() => setGameKind(k)}>{l}</button>
                ))}
              </div>

              <div className="games-hero">
                <div className="games-hero-icon"><Icon name="games" size={30} /></div>
                <div className="games-hero-text">
                  <b>{gameKind === 'chess' ? 'Шахматы' : gameKind === 'ttt' ? 'Крестики-нолики' : 'Слова'}</b>
                  <span className="muted small">
                    {gameKind === 'chess' ? <>Ваш рейтинг · <b className="chess-rating">{myRating}</b></> : gameKind === 'ttt' ? 'Три в ряд с другом' : 'Слово на последнюю букву'}
                  </span>
                </div>
                <button className="btn small" onClick={() => setModal('chessInvite')}>Играть</button>
              </div>

              {gameKind === 'chess' && (gameStats.w + gameStats.l + gameStats.d) > 0 && (
                <div className="game-stats">
                  <div><b>{gameStats.w}</b><span className="muted small">{pluralWord(gameStats.w, 'победа', 'победы', 'побед')}</span></div>
                  <div><b>{gameStats.l}</b><span className="muted small">{pluralWord(gameStats.l, 'поражение', 'поражения', 'поражений')}</span></div>
                  <div><b>{gameStats.d}</b><span className="muted small">{pluralWord(gameStats.d, 'ничья', 'ничьи', 'ничьих')}</span></div>
                </div>
              )}

              {gameInvites.length > 0 && (
                <>
                  <div className="section-title">Приглашения</div>
                  {gameInvites.map((g) => (
                    <div key={g.id} className="game-row invite">
                      <Avatar av={db.avatars[g.peer]} name={g.peerName} size={44} sk={db.sk} />
                      <div className="game-meta"><b>{g.peerName}</b><span className="muted small">приглашает в {kindTitle(g)}</span></div>
                      <div className="game-actions">
                        <button className="btn small" onClick={() => { acceptGame(g); setChessId(g.id) }}>Принять</button>
                        <button className="btn ghost small" onClick={() => declineGame(g)}>Отклонить</button>
                      </div>
                    </div>
                  ))}
                </>
              )}

              {gameActive.length > 0 && (
                <>
                  <div className="section-title">Активные</div>
                  {gameActive.map((g) => {
                    const my = myTurnOf(g)
                    return (
                      <button key={g.id} className="game-row" onClick={() => setChessId(g.id)}>
                        <Avatar av={db.avatars[g.peer]} name={g.peerName} size={44} sk={db.sk} />
                        <div className="game-meta"><b>{g.peerName}</b><span className={'muted small' + (my ? ' game-my-turn' : '')}>{my ? 'Ваш ход' : 'Ход соперника'}</span></div>
                        <span className="game-side">{g.type === 'ttt' ? (g.color === 'x' ? '✕' : '○') : g.type === 'words' ? '🔤' : (g.color === 'w' ? '♔' : '♚')}</span>
                      </button>
                    )
                  })}
                </>
              )}

              {gamePending.length > 0 && (
                <>
                  <div className="section-title">Ожидают ответа</div>
                  {gamePending.map((g) => (
                    <div key={g.id} className="game-row">
                      <Avatar av={db.avatars[g.peer]} name={g.peerName} size={44} sk={db.sk} />
                      <div className="game-meta"><b>{g.peerName}</b><span className="muted small">приглашение отправлено</span></div>
                      <span className="game-side muted small">ждём…</span>
                    </div>
                  ))}
                </>
              )}

              {gameFinished.length > 0 && (
                <>
                  <div className="section-title">История</div>
                  {gameFinished.map((g) => {
                    const r = resultForGame(g)
                    return (
                      <button key={g.id} className="game-row" onClick={() => setChessId(g.id)}>
                        <Avatar av={db.avatars[g.peer]} name={g.peerName} size={44} sk={db.sk} />
                        <div className="game-meta">
                          <b>{g.peerName}</b>
                          <span className="muted small">{g.finishedAt ? new Date(g.finishedAt).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }) + ' · ' : ''}{kindTitle(g)}</span>
                        </div>
                        <span className={'game-result ' + r.cls}>{r.t}</span>
                      </button>
                    )
                  })}
                </>
              )}

              {listGames.length === 0 && (
                <div className="empty">
                  <div className="empty-icon"><Icon name="games" size={38} /></div>
                  <h2>Пока нет партий</h2>
                  <p className="muted">Пригласи друга из своих чатов.</p>
                  <button className="btn" onClick={() => setModal('chessInvite')}>Новая игра</button>
                </div>
              )}
            </main>
            )
          ) : tab === 'watch' ? (
            <Watch
              me={{ sk: db.sk, pub, name: db.name || 'Участник', av: db.avatar }}
              contacts={(contacts || []).map(([p, n]) => ({ pub: p, name: n, av: (db.avatars || {})[p] || null }))}
            />
          ) : tab === 'weather' ? (
            <Weather />
          ) : null}

          {/* Keep the player mounted on every tab: unmounting it stopped the
              <audio> element and the music died when switching tabs. */}
          <div style={{ display: tab === 'music' ? 'contents' : 'none' }}>
            <Music
              playlists={db.music}
              onPlaylists={(v) => setDb((s) => ({ ...s, music: typeof v === 'function' ? v(s.music || []) : v }))}
              likes={db.musicLikes}
              onLikes={(v) => setDb((s) => ({ ...s, musicLikes: typeof v === 'function' ? v(s.musicLikes || []) : v }))}
            />
          </div>

          <nav className="tabbar" ref={tabbarRef}>
            <button className={tab === 'chats' ? 'on' : ''} onClick={() => setTab('chats')}><Icon name="chat" size={22} /> Чаты</button>
            <button className={tab === 'schedule' ? 'on' : ''} onClick={() => setTab('schedule')}><Icon name="clock" size={22} /> Расписание</button>
            <button className={tab === 'games' ? 'on' : ''} onClick={() => setTab('games')}><Icon name="games" size={22} /> Игры{gamesUnseen > 0 ? <span className="nav-badge">{gamesUnseen}</span> : null}</button>
            <button className={tab === 'watch' ? 'on' : ''} onClick={() => setTab('watch')}><Icon name="circle-video" size={22} /> Вместе</button>
            <button className={tab === 'weather' ? 'on' : ''} onClick={() => setTab('weather')}><Icon name="cloud" size={22} /> Погода</button>
            <button className={tab === 'music' ? 'on' : ''} onClick={() => setTab('music')}><Icon name="volume" size={22} /> Музыка</button>
          </nav>
        </>
      )}

      {view === 'chat' && active && (
        <div className="chat-screen" key={active.id}>
          <header className="top">
            <button className="icon" aria-label="Назад" onClick={() => { sfx('close'); persistDraft(draft); setView('list'); setActiveId(null); setDraft(''); setPending([]); setReplyTo(null); setEditing(null) }}><Icon name="back" size={22} /></button>
            <div className="chat-title" onClick={() => { if (isDm(active)) openUser(active.peer, active.name); else { setChatName(active.name); setModal(active.type === 'saved' ? 'chatsaved' : 'chat') } }}>
              <Avatar av={isDm(active) ? (db.avatars[active.peer] || active.avatar) : active.avatar} name={active.name} size={34} sk={db.sk} />
              <div className="chat-title-text">
                <div className="chat-title-name">{active.name}</div>
                <div className="muted small">
                {typers.length ? <>{typers[0][1].n} печатает<span className="dots"><i /><i /><i /></span></> : active.type === 'saved' ? 'избранное' : active.type === 'channel' ? 'канал' : isDm(active) ? (peerOnline ? 'в сети' : (lastSeenText(lastSeenTs) || 'личный чат')) : `${members.length} участн. · ${online ? 'на связи' : 'подключение…'}`}
              </div>
              </div>
            </div>
            {isDm(active) && <button className="icon" onClick={() => startCall(false)} title="Позвонить"><Icon name="phone" size={21} /></button>}
            <button className="icon" aria-label="Информация о чате" onClick={() => { setChatName(active.name); setModal(isDm(active) ? 'chatdm' : active.type === 'saved' ? 'chatsaved' : 'chat') }}><Icon name="more" size={21} /></button>
          </header>

          {pinnedMsg && (
            <div className="pinned-bar" onClick={() => document.getElementById('m-' + pinnedMsg.id)?.scrollIntoView({ block: 'center', behavior: 'smooth' })}>
              <span className="pin-ico"><Icon name="pin" size={18} /></span>
              <div className="pin-body">
                <div className="pin-title">Закреплённое сообщение</div>
                <div className="pin-text">{pinnedMsg.x || (pinnedMsg.a?.length ? 'вложение' : '')}</div>
              </div>
              <button className="icon" aria-label="Открепить сообщение" onClick={(e) => { e.stopPropagation(); unpinMsg() }}><Icon name="close" size={17} /></button>
            </div>
          )}

          {isDm(active) && blockedSet.has(active.peer) && (
            <div className="blocked-banner">
              <span>Вы заблокировали этого пользователя — его сообщения скрыты.</span>
              <button className="link" onClick={() => toggleBlock(active.peer)}>Разблокировать</button>
            </div>
          )}
          <main className={'messages wp-' + effectiveWallpaper + (db.wallpaperAnim ? ' wp-anim' : '')} style={db.wallpaper !== false && effectiveWallpaper === 'custom' && customWallpaper ? { backgroundImage: `linear-gradient(rgba(0,0,0,${Math.min(60, db.wallpaperDim || 0) / 100}), rgba(0,0,0,${Math.min(60, db.wallpaperDim || 0) / 100})), url(${customWallpaper})`, backgroundSize: 'cover', backgroundPosition: 'center' } : undefined} ref={messagesRef} onScroll={() => { const el = messagesRef.current; if (!el) return; setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 220); if (el.scrollTop < 80) loadOlder() }}>
            {loadingOlder && <div className="older">загрузка истории…</div>}
            {messages.length === 0 && (
              <div className="hint">
                <p>Сообщений пока нет.</p>
                <p className="muted">{isDm(active) ? 'Напиши первым.' : 'Открой меню ⋯ и пришли ссылку-приглашение.'}</p>
              </div>
            )}
            {<MessageList
              messages={messages}
              pub={pub}
              sk={db.sk}
              highlightId={highlightId}
              openedAtRef={openedAtRef}
              noAnimRef={noAnimRef}
              maxReadIdx={maxReadIdx}
              reactions={reactions}
              trans={trans}
              trs={trs}
              bursts={bursts}
              api={msgApiRef}
              touchRef={touchRef}
              lpRef={lpRef}
              lastTapRef={lastTapRef}
            />}
            <div ref={endRef} />
          </main>

          {!atBottom && (
            <button className="scroll-down" onClick={() => { const el = messagesRef.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }); setAtBottom(true) }}><Icon name="arrow-down" size={20} /></button>
          )}

          {pending.length > 0 && !(active.type === 'channel' && active.owner !== pub) && (
            <div className="pending">
              {pending.map((p) => (
                <PendingItem key={p.id} p={p} onRemove={() => removePending(p.id)} />
              ))}
            </div>
          )}

          {editing && !(active.type === 'channel' && active.owner !== pub) && (
            <div className="reply-bar">
              <div className="reply-info">
                <div className="reply-author">Редактирование</div>
                <div className="reply-text">{editing.x}</div>
              </div>
              <button className="icon" aria-label="Отменить редактирование" onClick={() => { setEditing(null); setDraft('') }}><Icon name="close" size={19} /></button>
            </div>
          )}

          {replyTo && !(active.type === 'channel' && active.owner !== pub) && (
            <div className="reply-bar">
              <div className="reply-info">
                <div className="reply-author">{replyTo.n || 'сообщение'}</div>
                <div className="reply-text">{replyTo.x || (replyTo.a?.length ? 'вложение' : '')}</div>
              </div>
              <button className="icon" aria-label="Отменить ответ" onClick={() => setReplyTo(null)}><Icon name="close" size={19} /></button>
            </div>
          )}

          {active.type === 'channel' && active.owner !== pub ? (
            <div className="readonly-bar">В канале публикует только автор</div>
          ) : (
            <>
            {aiBusy && (
              <div className="ai-thinking">
                <span className="ai-spark"><Icon name="ai" size={18} /></span>
                <span className="ai-dots"><i /><i /><i /></span>
                <span className="ai-think-t">ИИ думает…</span>
              </div>
            )}
            {aiOpen && !aiBusy && (
              <div className="ai-sheet">
                {!aiMode ? (
                  <div className="ai-opts">
                    <button className="ai-opt" onClick={() => runAi('fix')}>
                      <span className="ai-ico"><Icon name="check" size={20} /></span>
                      <span className="ai-opt-t">Исправить ошибки</span>
                      <span className="ai-opt-d">Орфография и пунктуация в тексте выше</span>
                    </button>
                    <button className="ai-opt" onClick={() => { setAiMode('style'); setAiInput('') }}>
                      <span className="ai-ico"><Icon name="palette" size={20} /></span>
                      <span className="ai-opt-t">Стилизовать</span>
                      <span className="ai-opt-d">Опиши, как переписать текст</span>
                    </button>
                    <button className="ai-opt" onClick={() => { setAiMode('write'); setAiInput('') }}>
                      <span className="ai-ico"><Icon name="edit" size={20} /></span>
                      <span className="ai-opt-t">Придумать текст</span>
                      <span className="ai-opt-d">Опиши, что нужно написать</span>
                    </button>
                  </div>
                ) : (
                  <div className="ai-input">
                    <div className="ai-input-title">{aiMode === 'style' ? 'Как стилизовать текст?' : 'Какой текст придумать?'}</div>
                    <textarea
                      className="field"
                      autoFocus
                      rows={2}
                      placeholder={aiMode === 'style' ? 'Например: официально, дружелюбно, весело, коротко' : 'Например: поздравление с днём рождения другу'}
                      value={aiInput}
                      onChange={(e) => setAiInput(e.target.value)}
                    />
                    <div className="ai-input-actions">
                      <button className="btn ghost" onClick={() => setAiMode(null)}>Назад</button>
                      <button className="btn" disabled={!aiInput.trim()} onClick={() => runAi(aiMode, aiInput)}>Готово</button>
                    </div>
                  </div>
                )}
              </div>
            )}
            <form className="composer" onSubmit={(e) => { e.preventDefault(); submit() }}>
              <button
                type="button"
                className="icon attach-btn"
                style={recording ? { visibility: 'hidden' } : undefined}
                onClick={() => setAttachOpen((v) => !v)}
                title="Вложение"
              >
                <Icon name="attach" size={22} />
              </button>
              <button
                type="button"
                className={'icon ai-btn' + (aiOpen ? ' on' : '')}
                style={recording ? { visibility: 'hidden' } : undefined}
                onClick={() => { setAttachOpen(false); setAiOpen((v) => !v); setAiMode(null); setAiInput('') }}
                title="ИИ-помощник"
              >
                <Icon name="ai" size={22} />
              </button>
              {recording ? (
                <div className={'rec-inline' + (recLocked ? ' locked' : '')}>
                  <span className="rec-dot" />
                  <span className="rec-time">{mmss(recSec)}</span>
                  {recLocked
                    ? <span className="muted small">закреплено — можно не держать</span>
                    : <span className="muted small rec-hint"><Icon name="chevron-up" size={14} /> вверх, чтобы закрепить</span>}
                </div>
              ) : (
                <textarea ref={inputRef} className="field composer-input" rows={1} placeholder="Сообщение" value={draft} onFocus={() => { setTimeout(() => { const el = messagesRef.current; if (el) el.scrollTop = el.scrollHeight }, 300) }} onChange={(e) => { setDraft(e.target.value); sendTyping(); saveDraft(e.target.value) }} onKeyDown={(e) => { if (e.nativeEvent && e.nativeEvent.isComposing) return; if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() } }} maxLength={4000} />
              )}
              {(() => {
                const canSend = !!(draft.trim() || pending.length) && !recording
                const uploading = pending.some((p) => p.status === 'uploading')
                if (canSend && uploading) return <button className="send" type="button" disabled><span className="spinner" /></button>
                // One and the same button element across states, so the finger keeps its capture while recording.
                const cls = 'send' + (recording ? ' rec' : canSend ? '' : ' mic')
                const onClick = () => {
                  if (recording) {
                    // Ignore the release click that immediately follows locking; a later tap sends.
                    if (recLockedRef.current && Date.now() - recLockedAtRef.current < 400) return
                    stopRec()
                  } else if (!canSend) onRecTap()
                }
                return (
                  <button
                    className={cls}
                    type={canSend && !recording ? 'submit' : 'button'}
                    onMouseDown={(e) => e.preventDefault()}
                    onPointerDown={!canSend && !recording ? onRecDown : undefined}
                    onPointerMove={onRecMove}
                    onPointerUp={onRecUp}
                    onPointerCancel={onRecUp}
                    onClick={onClick}
                    title={recording || canSend ? 'Отправить' : (recMode === 'voice' ? 'Удерживай — голосовое, вверх — закрепить' : 'Удерживай — кружок, вверх — закрепить')}
                  >
                    {recording || canSend ? <Icon name="send" size={21} /> : <Icon name={recMode === 'voice' ? 'mic' : 'circle-video'} size={22} />}
                  </button>
                )
              })()}
            </form>
            {recording && (
              <button className="rec-cancel" type="button" onClick={cancelRec}>
                <Icon name="trash" size={18} /> Отменить
              </button>
            )}

          {attachOpen && (
            <div className="attach-panel">
              <button onClick={openGallery}><Icon name="image" size={20} /> Фото и видео</button>
              <button onClick={openCamera}><Icon name="camera" size={20} /> Камера</button>
              <button onClick={() => fileRef.current?.click()}><Icon name="file" size={20} /> Файл</button>
              <button onClick={startRec}><Icon name="mic" size={20} /> Голосовое</button>
              <button onClick={startVnote}><Icon name="circle-video" size={20} /> Видео кружок</button>
              <button onClick={sendGeo}><Icon name="location" size={20} /> Геопозиция</button>
              <button onClick={sendDice}><Icon name="smile" size={20} /> Кубик 🎲</button>
              <button onClick={() => { setAttachOpen(false); setStickerOpen(true) }}><Icon name="sticker" size={20} /> Стикеры</button>
              <button onClick={() => stickerRef.current?.click()}><Icon name="image" size={20} /> Стикер из фото</button>
            </div>
          )}

          <input ref={photoRef} type="file" accept="image/*,video/*" multiple hidden onChange={onPickPhotos} />
          <input ref={fileRef} type="file" multiple hidden onChange={onPickFiles} />
          <input ref={stickerRef} type="file" accept="image/*" hidden onChange={onPickSticker} />
          <input ref={groupAvRef} type="file" accept="image/*" hidden onChange={onPickGroupAvatar} />
            </>
          )}
        </div>
      )}

      <input ref={avatarRef} type="file" accept="image/*" hidden onChange={onPickAvatar} />
      <input ref={packInputRef} type="file" accept="image/*" multiple hidden onChange={(e) => { const fs = [...(e.target.files || [])]; e.target.value = ''; createPack(fs) }} />

      {modal && (
        <div className="overlay" onClick={(e) => { if (e.target === e.currentTarget) setModal(null) }}>
          <div className="sheet">
            {modal === 'search' && (
              <>
                <h3>Поиск по чату</h3>
                <input className="field" autoFocus placeholder="Слово или фраза" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} />
                <div className="search-results">
                  {searchQuery.trim() ? (
                    (() => {
                      const q = searchQuery.trim().toLowerCase()
                      const found = messages.filter((m) => (m.x || '').toLowerCase().includes(q)).slice(-60).reverse()
                      if (!found.length) return <p className="muted small">Ничего не найдено.</p>
                      return found.map((m) => (
                        <button key={m.id} className="search-item" onClick={() => { setModal(null); setTimeout(() => document.getElementById('m-' + m.id)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60) }}>
                          <div className="muted small">{m.n || short(m.pub)} · {fmtTime(m.at)}</div>
                          <div>{m.x}</div>
                        </button>
                      ))
                    })()
                  ) : (
                    <p className="muted small">Поиск идёт по загруженным сообщениям этого чата.</p>
                  )}
                </div>
              </>
            )}

            {modal === 'new' && (
              <>
                <h3>Новое</h3>
                <button className="btn wide" onClick={() => { setSearchInput(''); setSearchResult(null); setModal('find') }}>Написать по @username</button>
                <button className="btn ghost wide" onClick={() => { setChatName(''); setModal('create') }}>Создать группу</button>
                <button className="btn ghost wide" onClick={() => { setChatName(''); setModal('createChannel') }}>Создать канал</button>
                <button className="btn ghost wide" onClick={() => setModal('join')}>Присоединиться по ссылке</button>
                <button className="btn ghost wide" onClick={openSaved}><Icon name="saved" size={18} /> Избранное</button>
              </>
            )}

            {modal === 'find' && (
              <>
                <h3>Найти человека</h3>
                <div className="copy-row">
                  <input className="field" placeholder="@username" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') doSearch() }} autoFocus />
                  <button className="btn small" onClick={doSearch}>Найти</button>
                </div>
                {searching && <p className="muted small">Ищу по реле…</p>}
                {searchResult === 'none' && <p className="muted small">Никого не нашёл. Проверь написание — или попроси ссылку-приглашение в группу.</p>}
                {searchResult && searchResult !== 'none' && (
                  <div className="member-row">
                    <Avatar av={searchResult.av} name={searchResult.name} size={34} sk={db.sk} />
                    <div className="member-name">
                      {searchResult.name}
                      <div className="muted small">@{searchResult.username}</div>
                    </div>
                    <button className="btn tiny" onClick={() => startDm(searchResult.pub, searchResult.name, searchResult.av)}>Написать</button>
                  </div>
                )}
                <p className="muted small">Поиск идёт несколько секунд: запрос уходит на несколько серверов.</p>
              </>
            )}

            {modal === 'user' && profileUser && (
              <>
                <div className="profile-row">
                  <Avatar av={db.avatars[profileUser.pub] || profileUser.av} name={profileUser.name} size={72} sk={db.sk} />
                  <div>
                    <div className="profile-name">{profileUser.name}</div>
                    <div className="muted small">{profileUser.username ? '@' + profileUser.username : short(profileUser.pub)}</div>
                  </div>
                </div>
                <button className="btn wide" onClick={() => { startDm(profileUser.pub, profileUser.name, profileUser.av); setModal(null) }}>Написать</button>
                <button className="btn ghost wide" onClick={() => { startDm(profileUser.pub, profileUser.name, profileUser.av); startCall(false, profileUser.pub, profileUser.name); setModal(null) }}>Позвонить</button>
                <button className="btn ghost wide" onClick={() => { startDm(profileUser.pub, profileUser.name, profileUser.av); startCall(true, profileUser.pub, profileUser.name); setModal(null) }}>Видеозвонок</button>
                <button className="btn ghost wide" onClick={() => { toggleBlock(profileUser.pub) }}>{(db.blocked || []).includes(profileUser.pub) ? '🔓 Разблокировать' : '🚫 Заблокировать'}</button>
              </>
            )}

            {modal === 'gallery' && active && (
              <>
                <h3>Медиа и файлы</h3>
                <div className="gallery">
                  {chatMsgs.filter((m) => !isControl(m) && m.a?.length).flatMap((m) => m.a)
                    .filter((at) => ['photo', 'video', 'sticker', 'file', 'videonote'].includes(at.kind))
                    .map((at, i) => <MediaItem key={i} at={at} sk={db.sk} onPhoto={setViewer} onVnote={(a, r) => setVnZoom({ at: a, rect: r })} />)}
                </div>
                {!chatMsgs.some((m) => m.a?.length) && <p className="muted small">Пока нет вложений.</p>}
              </>
            )}

            {modal === 'forward' && (
              <>
                <h3>Переслать в…</h3>
                <div className="members">
                  {db.chats.filter((c) => c.id !== activeId).map((c) => (
                    <button key={c.id} className="member-row fwd-row" onClick={() => { forwardMsg(c); setModal(null) }}>
                      <Avatar av={isDm(c) ? (db.avatars[c.peer] || c.avatar) : null} name={c.name} size={34} sk={db.sk} />
                      <span className="member-name">{c.name}</span>
                    </button>
                  ))}
                  {db.chats.filter((c) => c.id !== activeId).length === 0 && <p className="muted small">Нет других чатов.</p>}
                </div>
              </>
            )}

            {modal === 'chatsaved' && active && (
              <>
                <h3>{active.name}</h3>
                <div className="member-count">личные сохранённые сообщения — видишь только ты</div>
                <label className="label">Переименовать</label>
                <div className="copy-row">
                  <input className="field" value={chatName} onChange={(e) => setChatName(e.target.value)} maxLength={48} />
                  <button className="btn small ghost" onClick={renameChat}>ОК</button>
                </div>
                <button className="btn danger wide" onClick={leaveChat}>Удалить чат</button>
              </>
            )}

            {modal === 'recovery' && (
              <>
                <h3>Код восстановления</h3>
                <p className="muted small">Сохрани этот код. С ним можно восстановить пароль, если забудешь.</p>
                <div className="copy-row">
                  <input className="field mono small" readOnly value={recoveryCode} onFocus={(e) => e.target.select()} />
                  <button className="btn small" onClick={() => copy(recoveryCode)}>Копировать</button>
                </div>
                <p className="muted small">Код хранится только на этом устройстве. Сервер видит лишь зашифрованную копию аккаунта.</p>
                <button className="btn wide" onClick={() => { setRecoveryCode(''); setModal(null) }}>Я сохранил</button>
              </>
            )}

            {modal === 'diag' && diag && (
              <>
                <h3>Диагностика уведомлений</h3>
                {diag.map((line, i) => <p key={i} className="muted small">{line}</p>)}
                <button className="btn wide" onClick={() => { setDiag(null); setModal(null) }}>Понятно</button>
              </>
            )}

            {modal === 'tg' && (
              <>
                <h3>Привязка Telegram</h3>
                <p className="muted small">Открой ссылку, нажми в боте «Start» и вернись сюда нажать «Проверить».</p>
                <div className="copy-row">
                  <input className="field mono small" readOnly value={tgUrl} onFocus={(e) => e.target.select()} />
                  <button className="btn small" onClick={() => copy(tgUrl)}>Копировать</button>
                </div>
                <a className="btn wide" href={tgUrl} target="_blank" rel="noreferrer">Открыть Telegram</a>
                <button className="btn ghost wide" onClick={checkTelegram}>Проверить привязку</button>
              </>
            )}

            {modal === 'bind' && (
              <>
                <h3>Привязать логин</h3>
                <p className="muted small">Текущий аккаунт и чаты будут сохранены в зашифрованном виде и станут доступны на других устройствах по логину и паролю.</p>
                <input className="field" placeholder="Логин" value={loginInput} onChange={(e) => setLoginInput(e.target.value)} autoCapitalize="none" />
                <input className="field" type="password" placeholder="Пароль (минимум 8 символов)" value={passInput} onChange={(e) => setPassInput(e.target.value)} />
                <input className="field" type="email" placeholder="Почта для кода при входе (необязательно)" value={emailInput} onChange={(e) => setEmailInput(e.target.value)} />
                <button className="btn wide" onClick={bindAccount}>Привязать</button>
                <p className="muted small">Пароль не хранится на сервере. Восстановить его нельзя.</p>
              </>
            )}

            {modal === 'otp' && (
              <>
                <h3>Код из письма</h3>
                <p className="muted small">Отправили код на {otpHint}. Действует 10 минут. Это устройство запомним на 30 дней.</p>
                <input className="field mono" placeholder="6 цифр" inputMode="numeric" maxLength={6} value={otpCode} onChange={(e) => setOtpCode(e.target.value)} />
                <button className="btn wide" onClick={verifyOtp}>Войти</button>
                <button className="link" onClick={resendOtp}>Отправить код ещё раз</button>
                <button className="link" onClick={() => { setModal(null); setBusy('') }}>Отмена</button>
              </>
            )}

            {modal === 'email' && (
              <>
                <h3>Почта для кодов</h3>
                <p className="muted small">Если почта указана, при входе по логину и паролю будет приходить код подтверждения. Оставь поле пустым, чтобы отключить.</p>
                <input className="field" type="email" placeholder="you@example.com" value={emailInput} onChange={(e) => setEmailInput(e.target.value)} />
                <button className="btn wide" onClick={saveEmail}>Сохранить</button>
              </>
            )}

            {modal === 'password' && (
              <>
                <h3>Сменить пароль</h3>
                <input className="field" type="password" placeholder="Новый пароль (минимум 8 символов)" value={newPass} onChange={(e) => setNewPass(e.target.value)} />
                <button className="btn wide" onClick={changePassword}>Сохранить</button>
                <p className="muted small">Аккаунт перешифруется новым паролем. На других устройствах для нового входа понадобится новый пароль.</p>
              </>
            )}

            {modal === 'settings' && (
              <>
                <div className="sheet-head-row">
                  {settingsPage ? (
                    <button className="icon sheet-back" onClick={() => openSettingsPage(null)} title="Назад"><Icon name="back" size={20} /></button>
                  ) : null}
                  <h3>{settingsPage ? ((SETTINGS_SECTIONS.find((x) => x.id === settingsPage) || {}).name || 'Настройки') : 'Настройки'}</h3>
                </div>
                <div className="settings-pages" data-page={settingsPage || 'main'}>
                  {!settingsPage && (
                    <>
                      <button className={'settings-profile' + (profileCover ? ' has-cover' : '')} style={profileCover ? { backgroundImage: profileCover } : undefined} onClick={() => { setNameInput(db.name); setUnameInput(db.username || ''); setShowKey(false); setModal('profile') }}>
                        <Avatar av={db.avatar} name={db.name} size={52} sk={db.sk} />
                        <span className="sp-meta">
                          <b>{db.name || 'Без имени'}{db.emojiStatus ? ' ' + db.emojiStatus : ''}</b>
                          <span className="muted small">{db.username ? '@' + db.username : (db.login || 'аккаунт')}</span>
                        </span>
                        <Icon name="chevron-down" size={18} style={{ transform: 'rotate(-90deg)' }} />
                      </button>
                      <div className="settings-nav">
                        {SETTINGS_SECTIONS.map((sct) => (
                          <button key={sct.id} className="settings-nav-row" onClick={() => openSettingsPage(sct.id)}>
                            <span className="sn-icon"><Icon name={sct.icon} size={20} /></span>
                            <span className="sn-meta"><b>{sct.name}</b><span className="muted small">{sct.sub}</span></span>
                            <span className="sn-arrow"><Icon name="chevron-down" size={18} style={{ transform: 'rotate(-90deg)' }} /></span>
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                <div className="settings-group" data-section="account">
                  <div className="settings-title">Профиль</div>
                  <button className="settings-row" onClick={() => { setNameInput(db.name); setUnameInput(db.username || ''); setShowKey(false); setModal('profile') }}>
                    <span>Имя, аватар, @username</span><span className="settings-arrow"><Icon name="chevron-down" size={16} style={{ transform: 'rotate(-90deg)' }} /></span>
                  </button>
                </div>
                <div className="settings-group" data-section="account">
                  <div className="settings-title">Аккаунт</div>
                  <div className="settings-row"><span>Логин</span><span className="settings-value">{db.login || 'не задан'}</span></div>
                  <div className="settings-row"><span>Почта</span><span className="settings-value">{db.email || 'не задана'}</span></div>
                  <button className="settings-row" onClick={() => { setEmailInput(db.email || ''); setModal('email') }}>
                    <span>{db.email ? 'Сменить почту' : 'Добавить почту для кодов'}</span><span className="settings-arrow"><Icon name="chevron-down" size={16} style={{ transform: 'rotate(-90deg)' }} /></span>
                  </button>
                  <button className="settings-row" onClick={db.tg ? unlinkTelegram : linkTelegram}>
                    <span>Telegram для кодов</span><span className="settings-value">{db.tg ? 'привязан' : 'привязать'}</span>
                  </button>
                  <button className="settings-row" onClick={() => { copy('https://ms-proxy.kirkic1.workers.dev/'); flash('Ссылка на приложение скопирована — отправь её другу'); }}>
                    <span>Пригласить в CornGram</span><span className="settings-value">ссылка</span>
                  </button>
                </div>
                <div className="settings-group" data-section="security">
                  <div className="settings-title">Вход и безопасность</div>
                  <button className="settings-row" onClick={toggleOtp}>
                    <span>Код при входе</span><span className="settings-value">{db.otp ? 'вкл' : 'выкл'}</span>
                  </button>
                  {!db.login ? (
                    <button className="settings-row" onClick={() => { setLoginInput(''); setPassInput(''); setModal('bind') }}>
                      <span>Привязать логин и пароль</span><span className="settings-arrow"><Icon name="chevron-down" size={16} style={{ transform: 'rotate(-90deg)' }} /></span>
                    </button>
                  ) : (
                    <button className="settings-row" onClick={() => { setNewPass(''); setModal('password') }}>
                      <span>Сменить пароль</span><span className="settings-arrow"><Icon name="chevron-down" size={16} style={{ transform: 'rotate(-90deg)' }} /></span>
                    </button>
                  )}
                  <button className="settings-row" onClick={testEmail}>
                    <span>Отправить тестовый код</span><span className="settings-arrow"><Icon name="chevron-down" size={16} style={{ transform: 'rotate(-90deg)' }} /></span>
                  </button>
                </div>
                <div className="settings-group" data-section="security">
                  <div className="settings-title">Устройства</div>
                  <button className="settings-row" onClick={() => { setSessions([]); setModal('sessions'); loadSessions() }}>
                    <span>Активные сеансы</span><span className="settings-value">смотреть</span>
                  </button>
                </div>
                <div className="settings-group" data-section="appearance">
                  <div className="settings-title">Оформление</div>
                  <div className="theme-grid">
                    {THEMES.map((t) => (
                      <button
                        key={t.id}
                        className={'theme-card' + ((db.theme || 'dark') === t.id ? ' active' : '')}
                        onClick={() => setDb((s) => ({ ...s, theme: t.id, ...(t.accent ? { accent: t.accent } : {}) }))}
                      >
                        <span className={'theme-prev prev-' + t.id} style={themePreview(t)} />
                        <span className="theme-name">{t.name}</span>
                        <span className="theme-sub">{t.sub}</span>
                      </button>
                    ))}
                  </div>
                  {db.theme === 'auto' ? (
                    <div className="auto-theme">
                      <div className="seg auto-mode">
                        <button className={db.autoMode !== 'sunset' ? 'on' : ''} onClick={() => setDb((s) => ({ ...s, autoMode: 'time' }))}>По часам</button>
                        <button className={db.autoMode === 'sunset' ? 'on' : ''} onClick={enableSunset}>По закату</button>
                      </div>
                      {db.autoMode === 'sunset' ? (
                        <p className="muted small center">
                          {autoSun
                            ? `Светло с ${String(Math.floor(autoSun.sunrise / 60)).padStart(2, '0')}:${String(autoSun.sunrise % 60).padStart(2, '0')} до ${String(Math.floor(autoSun.sunset / 60)).padStart(2, '0')}:${String(autoSun.sunset % 60).padStart(2, '0')}`
                            : 'Для этой широты закат не посчитать — тема останется тёмной'}
                          {db.geo ? ' · по твоей геолокации' : ' · по Тюмени'}
                        </p>
                      ) : (
                        <>
                          <label className="auto-time">Светлая с <input type="time" value={db.autoStart || '07:00'} onChange={(e) => setDb((s) => ({ ...s, autoStart: e.target.value || '07:00' }))} /></label>
                          <label className="auto-time">Тёмная с <input type="time" value={db.autoEnd || '23:00'} onChange={(e) => setDb((s) => ({ ...s, autoEnd: e.target.value || '23:00' }))} /></label>
                        </>
                      )}
                    </div>
                  ) : null}
                  <div className="settings-row">
                    <span>Мои темы</span>
                    <button className="mini-btn" onClick={() => openThemeEditor(null)}>Создать тему</button>
                  </div>
                  {(db.customThemes || []).map((t) => (
                    <div key={t.id} className={'custom-theme-row' + (db.theme === 'user:' + t.id ? ' active' : '')}>
                      <span className="ct-swatch" style={{ background: themePalette(t).vars['--app-bg'] }} />
                      <span className="ct-name">{t.name}</span>
                      <div className="ct-actions">
                        <button className="mini-btn" onClick={() => setDb((s) => ({ ...s, theme: 'user:' + t.id }))}>Применить</button>
                        <button className="mini-btn ghost" onClick={() => openThemeEditor(t)}>Изменить</button>
                        <button className="mini-btn danger" onClick={() => deleteTheme(t.id)}>Удалить</button>
                      </div>
                    </div>
                  ))}
                  <div className="settings-row">
                    <span>Акцент</span>
                    <div className="swatches">
                      {ACCENTS.map((a) => (
                        <button key={a.id} className={`swatch ${(db.accent || 'blue') === a.id ? 'active' : ''}`} style={{ background: `linear-gradient(135deg, ${a.a}, ${a.b})` }} onClick={() => setDb((s) => ({ ...s, accent: a.id }))} />
                      ))}
                      <label className={'swatch custom' + (/^#[0-9a-f]{6}$/i.test(db.accent || '') ? ' active' : '')} title="Свой цвет">
                        <input type="color" value={/^#[0-9a-f]{6}$/i.test(db.accent || '') ? db.accent : '#3b82f6'} onChange={(e) => setDb((s) => ({ ...s, accent: e.target.value }))} />
                      </label>
                    </div>
                  </div>
                  <div className="settings-row">
                    <span>Размер текста</span>
                    <div className="seg">
                      {FONT_SCALES.map(([id, name]) => (
                        <button key={id} className={(db.fontScale || 'normal') === id ? 'on' : ''} onClick={() => setDb((s) => ({ ...s, fontScale: id }))}>{name}</button>
                      ))}
                    </div>
                  </div>
                  <div className="settings-row">
                    <span>Шрифт</span>
                    <div className="seg seg-wrap">
                      {FONT_FAMILIES.map(([id, name]) => (
                        <button key={id} className={(db.fontFamily || 'system') === id ? 'on' : ''} onClick={() => setDb((s) => ({ ...s, fontFamily: id }))}>{name}</button>
                      ))}
                    </div>
                  </div>
                  <div className="settings-row">
                    <span>Толщина текста</span>
                    <div className="seg">
                      {MSG_WEIGHTS.map(([id, name]) => (
                        <button key={id} className={(db.msgWeight || 'normal') === id ? 'on' : ''} onClick={() => setDb((s) => ({ ...s, msgWeight: id }))}>{name}</button>
                      ))}
                    </div>
                  </div>
                  <div className="settings-row">
                    <span>Emoji-статус</span>
                    <span className="settings-value">{db.emojiStatus || 'нет'}</span>
                  </div>
                  <div className="emoji-status-row">
                    {EMOJI_STATUSES.map((e) => (
                      <button key={e || 'off'} className={'emoji-status-btn' + ((db.emojiStatus || '') === e ? ' active' : '')} onClick={() => setDb((s) => ({ ...s, emojiStatus: e }))}>{e || 'нет'}</button>
                    ))}
                  </div>
                  <div className="settings-row">
                    <span>Углы сообщений</span>
                    <div className="seg">
                      {BUBBLE_STYLES.map(([id, name]) => (
                        <button key={id} className={(db.bubbleStyle || 'classic') === id ? 'on' : ''} onClick={() => setDb((s) => ({ ...s, bubbleStyle: id, msgRadius: BUBBLE_RADIUS[id] }))}>{name}</button>
                      ))}
                    </div>
                  </div>
                  <div className="settings-row slider-row">
                    <span>Скругление · {db.msgRadius || 16}px</span>
                    <input type="range" min="4" max="30" step="1" value={db.msgRadius || 16} onChange={(e) => setDb((s) => ({ ...s, msgRadius: Number(e.target.value), bubbleStyle: 'custom' }))} />
                  </div>
                  <div className="settings-row slider-row">
                    <span>Ширина сообщений · {db.msgWidth || 76}%</span>
                    <input type="range" min="55" max="92" step="1" value={db.msgWidth || 76} onChange={(e) => setDb((s) => ({ ...s, msgWidth: Number(e.target.value) }))} />
                  </div>
                  <div className="settings-row slider-row">
                    <span>Расстояние · {db.msgGap ?? 3}px</span>
                    <input type="range" min="0" max="10" step="1" value={db.msgGap ?? 3} onChange={(e) => setDb((s) => ({ ...s, msgGap: Number(e.target.value) }))} />
                  </div>
                  <button className="settings-row" onClick={() => setModal('wallpaper')}>
                    <span>Обои чата</span><span className="settings-value">{db.wallpaperId === 'custom' ? 'своё фото' : ((WALLPAPERS.find((w) => w.id === (db.wallpaperId || 'default')) || WALLPAPERS[0]).name)}</span>
                  </button>
                  <button className="settings-row" onClick={() => setDb((s) => ({ ...s, wallpaperAnim: !s.wallpaperAnim }))}>
                    <span>Живые обои</span><span className="settings-value">{db.wallpaperAnim ? 'вкл' : 'выкл'}</span>
                  </button>
                  <button className="settings-row" onClick={() => setModal('profileBg')}>
                    <span>Фон профиля</span><span className="settings-value">{(PROFILE_COVERS.find(([id]) => id && id === db.profileBg) || PROFILE_COVERS[0])[1]}</span>
                  </button>
                  <button className="settings-row" onClick={() => setDb((s) => ({ ...s, avatarAnim: !s.avatarAnim }))}>
                    <span>Анимированные аватары</span><span className="settings-value">{db.avatarAnim ? 'вкл' : 'выкл'}</span>
                  </button>
                  <button className="settings-row" onClick={() => setDb((s) => ({ ...s, glow: s.glow === false }))}>
                    <span>Свечение фона</span><span className="settings-value">{db.glow === false ? 'выкл' : 'вкл'}</span>
                  </button>
                  <button className="settings-row" onClick={() => setDb((s) => ({ ...s, animations: s.animations === false }))}>
                    <span>Анимации</span><span className="settings-value">{db.animations === false ? 'выкл' : 'вкл'}</span>
                  </button>
                  <div className="row-buttons">
                    <button className="btn ghost" onClick={exportLook}>Экспорт вида</button>
                    <button className="btn ghost" onClick={() => setModal('appearanceIO')}>Импорт вида</button>
                  </div>
                  <button className="settings-row" onClick={() => setDb((s) => ({ ...s, theme: 'dark', accent: 'blue', fontScale: 'normal', fontFamily: 'system', msgWeight: 'normal', bubbleStyle: 'classic', msgRadius: 16, msgWidth: 76, msgGap: 3, glow: true, animations: true, wallpaperId: 'default', wallpaperCustom: '', wallpaper: true, wallpaperAnim: false, emojiStatus: '', sendEffect: 'auto', chatStyles: {}, profileBg: '', avatarAnim: false }))}>
                    <span>Сбросить оформление</span><span className="settings-value">по умолчанию</span>
                  </button>
                </div>
                <div className="settings-group" data-section="alarm">
                  <div className="settings-title">Умный будильник</div>
                  <button className="settings-row" onClick={() => patchAlarm({ enabled: !db.alarm.enabled })}>
                    <span>Умный будильник</span>
                    <span className={'settings-value' + (db.alarm.enabled ? ' on' : '')}>{db.alarm.enabled ? 'вкл' : 'выкл'}</span>
                  </button>

                  <div className={'alarm-stat' + (db.alarm.enabled ? ' on' : '')}>
                    <div className="alarm-stat-top">
                      <span className="alarm-stat-label">Следующее пробуждение</span>
                      <span className={'alarm-sync ' + alarmSyncState.kind}>{alarmSyncState.text}</span>
                    </div>
                    <div className="alarm-stat-time">{alarmNext ? fmtClock(alarmNext.at) : '—'}</div>
                    {alarmNext ? (
                      <div className="alarm-stat-row">
                        <span>{alarmNext.dateLabel}</span>
                        <span className="alarm-dot">·</span>
                        <span>через {fmtLeft(alarmNext.at - clockMin * 60000)}</span>
                      </div>
                    ) : (
                      <div className="alarm-stat-row">
                        <span>{db.alarm.enabled ? 'На выбранные дни занятий нет' : 'Будильник выключен'}</span>
                      </div>
                    )}
                    {alarmSmartNext ? (
                      <div className="alarm-stat-row">
                        <span>Первая пара в <b>{alarmSmartNext.lessonTime}</b>{alarmSmartNext.lessonTitle ? ' · ' + alarmSmartNext.lessonTitle : ''}</span>
                      </div>
                    ) : null}
                    {alarmSmartNext && alarmNext && alarmNext.smart === false ? (
                      <div className="alarm-stat-row muted">Умный будильник — {fmtClock(alarmSmartNext.at)}</div>
                    ) : null}
                    <div className="alarm-stat-row muted">
                      <span>{db.scheduleGroup ? 'Расписание группы ' + db.scheduleGroup.name : 'Группа не выбрана — открой вкладку «Расписание»'}</span>
                    </div>
                    {alarmPermWarn ? (
                      <div className="alarm-stat-row warn small">{alarmPermWarn}</div>
                    ) : null}
                    {schedFull && schedFull.at ? (
                      <div className="alarm-stat-row muted small">Обновлено {new Date(schedFull.at).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>
                    ) : null}
                  </div>

                  <div className="row-buttons">
                    <button className="btn ghost" onClick={testAlarm}>Проверить сигнал</button>
                    <button className="btn ghost" onClick={fixAlarmPerms}>Разрешения</button>
                  </div>

                  <div className="settings-row column">
                    <span>За сколько до первой пары</span>
                    <p className="muted small">Можно задать своё время для каждого дня недели. 0 — будильник в момент начала пары.</p>
                    {[1, 2, 3, 4, 5, 6, 0].map((wd) => (
                      <div className="alarm-lead" key={wd}>
                        <span className="alarm-lead-day">{ALARM_WEEK[wd]}</span>
                        <input
                          type="range"
                          min="0"
                          max="180"
                          step="5"
                          value={db.alarm.lead[wd] ?? 60}
                          onChange={(e) => patchLead(wd, Number(e.target.value))}
                        />
                        <span className="alarm-lead-val">{db.alarm.lead[wd] ?? 60} мин</span>
                      </div>
                    ))}
                  </div>

                  <div className="settings-row column">
                    <span>Дни, когда будильник работает</span>
                    <div className="alarm-days">
                      {[1, 2, 3, 4, 5, 6, 0].map((wd) => (
                        <button key={wd} className={'alarm-day' + (db.alarm.days.includes(wd) ? ' on' : '')} onClick={() => toggleAlarmDay(wd)}>{ALARM_WEEK[wd]}</button>
                      ))}
                    </div>
                    <p className="muted small">В дни без занятий будильник не сработает, даже если день включён.</p>
                  </div>

                  <div className="settings-title">Сигнал</div>
                  <div className="alarm-chips">
                    {ALARM_MELODIES.map(([id, name]) => (
                      <button key={id} className={'chip' + (db.alarm.melody === id ? ' active' : '')} onClick={() => patchAlarm({ melody: id })}>{name}</button>
                    ))}
                  </div>
                  <label className="settings-row alarm-file">
                    <span>Своя мелодия</span>
                    <span className="settings-value">{alarmSoundBusy ? '…' : (db.alarm.customSoundName || 'выбрать файл')}</span>
                    <input type="file" accept="audio/*" style={{ display: 'none' }} onChange={(e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) saveAlarmSound(f) }} />
                  </label>

                  <div className="settings-row column">
                    <span>Громкость · {db.alarm.volume}%</span>
                    <input type="range" min="0" max="100" step="5" value={db.alarm.volume} onChange={(e) => patchAlarm({ volume: Number(e.target.value) })} />
                  </div>
                  <button className="settings-row" onClick={() => patchAlarm({ ramp: !db.alarm.ramp })}>
                    <span>Постепенно увеличивать громкость</span><span className="settings-value">{db.alarm.ramp ? 'вкл' : 'выкл'}</span>
                  </button>
                  <button className="settings-row" onClick={() => patchAlarm({ vibrate: !db.alarm.vibrate })}>
                    <span>Вибрация</span><span className="settings-value">{db.alarm.vibrate ? 'вкл' : 'выкл'}</span>
                  </button>
                  {db.alarm.vibrate ? (
                    <div className="settings-row column">
                      <span>Интенсивность вибрации</span>
                      <div className="alarm-chips">
                        {ALARM_VIBES.map(([id, name]) => (
                          <button key={id} className={'chip' + (db.alarm.vibe === id ? ' active' : '')} onClick={() => patchAlarm({ vibe: id })}>{name}</button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className="settings-row column">
                    <span>Длительность сигнала · {db.alarm.duration} с</span>
                    <input type="range" min="5" max="300" step="5" value={db.alarm.duration} onChange={(e) => patchAlarm({ duration: Number(e.target.value) })} />
                  </div>
                  <div className="settings-row column">
                    <span>Повторных сигналов · {db.alarm.repeats}</span>
                    <input type="range" min="0" max="5" step="1" value={db.alarm.repeats} onChange={(e) => patchAlarm({ repeats: Number(e.target.value) })} />
                  </div>
                  <div className="settings-row column">
                    <span>Интервал между сигналами · {db.alarm.gap} мин</span>
                    <input type="range" min="1" max="30" step="1" value={db.alarm.gap} onChange={(e) => patchAlarm({ gap: Number(e.target.value) })} />
                  </div>
                  <div className="settings-row column">
                    <span>Отложить (snooze) · {db.alarm.snooze ? db.alarm.snooze + ' мин' : 'выкл'}</span>
                    <input type="range" min="0" max="30" step="1" value={db.alarm.snooze} onChange={(e) => patchAlarm({ snooze: Number(e.target.value) })} />
                  </div>

                  <div className="settings-title">Текст пробуждения</div>
                  <input className="field" maxLength="40" placeholder="Название" value={db.alarm.title} onChange={(e) => patchAlarm({ title: e.target.value })} />
                  <input className="field" maxLength="160" placeholder="Текст" value={db.alarm.text} onChange={(e) => patchAlarm({ text: e.target.value })} />
                  <p className="muted small">Можно вставить {'{time}'} — время первой пары, {'{lesson}'} — название пары, {'{group}'} — группа.</p>
                  <input className="field" maxLength="160" placeholder="Голосовое обращение (озвучим при срабатывании)" value={db.alarm.voice} onChange={(e) => patchAlarm({ voice: e.target.value })} />
                  <button className="settings-row" onClick={() => patchAlarm({ weather: !db.alarm.weather })}>
                    <span>Показывать погоду при пробуждении</span><span className="settings-value">{db.alarm.weather ? 'вкл' : 'выкл'}</span>
                  </button>
                  <button className="settings-row" onClick={() => patchAlarm({ brightness: !db.alarm.brightness })}>
                    <span>Постепенное пробуждение (яркость)</span><span className="settings-value">{db.alarm.brightness ? 'вкл' : 'выкл'}</span>
                  </button>
                  <button className="settings-row" onClick={() => patchAlarm({ emergency: !db.alarm.emergency })}>
                    <span>Экстренное отключение</span><span className="settings-value">{db.alarm.emergency ? 'вкл' : 'выкл'}</span>
                  </button>

                  <div className="settings-title">Задания на отключение</div>
                  <p className="muted small">Пока задания не выполнены, будильник не выключится. Все задания по желанию.</p>
                  <button className="settings-row" onClick={() => patchTasks({ math: !db.alarm.tasks.math })}>
                    <span>Математика</span><span className="settings-value">{db.alarm.tasks.math ? 'вкл' : 'выкл'}</span>
                  </button>
                  {db.alarm.tasks.math ? (
                    <>
                      <div className="settings-row column">
                        <span>Сложность</span>
                        <div className="alarm-chips">
                          {ALARM_DIFFICULTY.map(([id, name]) => (
                            <button key={id} className={'chip' + (db.alarm.tasks.difficulty === id ? ' active' : '')} onClick={() => patchTasks({ difficulty: id })}>{name}</button>
                          ))}
                        </div>
                      </div>
                      <div className="settings-row column">
                        <span>Примеров · {db.alarm.tasks.count}</span>
                        <input type="range" min="1" max="6" step="1" value={db.alarm.tasks.count} onChange={(e) => patchTasks({ count: Number(e.target.value) })} />
                      </div>
                    </>
                  ) : null}
                  <button className="settings-row" onClick={() => patchTasks({ memory: !db.alarm.tasks.memory })}>
                    <span>Память (последовательность цифр)</span><span className="settings-value">{db.alarm.tasks.memory ? 'вкл' : 'выкл'}</span>
                  </button>
                  {db.alarm.tasks.memory ? (
                    <div className="settings-row column">
                      <span>Цифр в последовательности · {db.alarm.tasks.memoryLength}</span>
                      <input type="range" min="3" max="9" step="1" value={db.alarm.tasks.memoryLength} onChange={(e) => patchTasks({ memoryLength: Number(e.target.value) })} />
                    </div>
                  ) : null}
                  <button className="settings-row" onClick={() => patchTasks({ logic: !db.alarm.tasks.logic })}>
                    <span>Логика</span><span className="settings-value">{db.alarm.tasks.logic ? 'вкл' : 'выкл'}</span>
                  </button>
                  <button className="settings-row" onClick={() => patchTasks({ typing: !db.alarm.tasks.typing })}>
                    <span>Напечатать фразу</span><span className="settings-value">{db.alarm.tasks.typing ? 'вкл' : 'выкл'}</span>
                  </button>
                  {db.alarm.tasks.typing ? (
                    <input className="field" maxLength="120" placeholder="Фраза, которую нужно напечатать" value={db.alarm.tasks.typingText} onChange={(e) => patchTasks({ typingText: e.target.value })} />
                  ) : null}
                  <button className="settings-row" onClick={() => patchTasks({ random: !db.alarm.tasks.random })}>
                    <span>Случайное задание</span><span className="settings-value">{db.alarm.tasks.random ? 'вкл' : 'выкл'}</span>
                  </button>
                  <p className="muted small">Если включено несколько заданий, при пробуждении покажем одно случайное.</p>

                  <div className="settings-title">Свои будильники</div>
                  <p className="muted small">Обычные будильники на любое время. Они не зависят от расписания.</p>
                  {(db.alarm.customs || []).map((c) => (
                    <div className="alarm-card" key={c.id}>
                      <div className="alarm-card-top">
                        <div className="alarm-card-main" onClick={() => setAlarmDraft({ ...c, tasks: { ...DEFAULT_TASKS, ...(c.tasks || {}) } })}>
                          <div className="alarm-card-time">{c.time}</div>
                          <div className="alarm-card-info">
                            <b>{c.title}</b>
                            <span>{c.days.map((d) => ALARM_WEEK[d]).join(' ')} · {(ALARM_MELODIES.find(([id]) => id === c.melody) || [, 'Мелодия'])[1]}</span>
                          </div>
                        </div>
                        <div className="alarm-card-side">
                          <button className={'alarm-toggle' + (c.enabled ? ' on' : '')} onClick={() => patchCustom(c.id, { enabled: !c.enabled })}><span /></button>
                        </div>
                      </div>
                      <div className="alarm-card-actions">
                        <button onClick={() => setAlarmDraft({ ...c, tasks: { ...DEFAULT_TASKS, ...(c.tasks || {}) } })}>Изменить</button>
                        <button onClick={() => copyCustom(c)}>Копировать</button>
                        <button className="danger" onClick={() => removeCustom(c.id)}>Удалить</button>
                      </div>
                    </div>
                  ))}
                  <button className="btn ghost wide" onClick={() => setAlarmDraft(newCustomDraft())}>+ Добавить будильник</button>
                </div>
                <div className="settings-group" data-section="notifications">
                  <div className="settings-title">Звук и уведомления</div>
                  <button className="settings-row" onClick={() => setDb((s) => ({ ...s, sound: s.sound === false }))}>
                    <span>Звук</span><span className="settings-value">{db.sound === false ? 'выкл' : 'вкл'}</span>
                  </button>
                  <button className="settings-row" onClick={enableNotifications}>
                    <span>Системные уведомления</span><span className="settings-value">{notifGranted ? 'вкл' : 'включить'}</span>
                  </button>
                  {Capacitor.isNativePlatform() && (
                    <button className="settings-row" onClick={toggleSchedNotif}>
                      <span>Расписание в шторке</span><span className="settings-value">{schedNotif ? 'вкл' : 'выкл'}</span>
                    </button>
                  )}
                  <button className="settings-row" onClick={() => testPush('message')}>
                    <span>Отправить тестовый пуш</span><span className="settings-arrow"><Icon name="chevron-down" size={16} style={{ transform: 'rotate(-90deg)' }} /></span>
                  </button>
                  <button className="settings-row" onClick={() => testPush('call')}>
                    <span>Проверить звонок в шторке</span><span className="settings-arrow"><Icon name="chevron-down" size={16} style={{ transform: 'rotate(-90deg)' }} /></span>
                  </button>
                </div>
                <div className="settings-group" data-section="chats">
                  <div className="settings-title">Чаты и сообщения</div>
                  <button className="settings-row" onClick={() => setDb((s) => ({ ...s, transcribe: s.transcribe === false }))}>
                    <span>Расшифровка голосовых</span><span className="settings-value">{db.transcribe === false ? 'выкл' : 'вкл'}</span>
                  </button>
                  <button className="settings-row" onClick={() => setDb((s) => ({ ...s, chatPreview: s.chatPreview === false }))}>
                    <span>Превью сообщений в списке</span><span className="settings-value">{db.chatPreview === false ? 'выкл' : 'вкл'}</span>
                  </button>
                  <div className="settings-row">
                    <span>Эффект при отправке</span>
                    <div className="seg seg-wrap">
                      {SEND_EFFECTS.map(([id, name]) => (
                        <button key={id} className={(db.sendEffect || 'auto') === id ? 'on' : ''} onClick={() => setDb((s) => ({ ...s, sendEffect: id }))}>{name}</button>
                      ))}
                    </div>
                  </div>
                  <div className="settings-row">
                    <span>Переводить сообщения на</span><span className="settings-value">{(TRANS_LANGS.find((l) => l[0] === (db.translateTo || 'ru')) || TRANS_LANGS[0])[1]}</span>
                  </div>
                  <div className="lang-chips">
                    {TRANS_LANGS.map(([code, name]) => (
                      <button key={code} className={'chip' + ((db.translateTo || 'ru') === code ? ' active' : '')} onClick={() => setDb((s) => ({ ...s, translateTo: code }))}>{name}</button>
                    ))}
                  </div>
                </div>
                <div className="settings-group" data-section="data">
                  <div className="settings-title">Данные</div>
                  <button className="settings-row" onClick={clearMediaCache}>
                    <span>Очистить кеш медиа</span><span className="settings-arrow"><Icon name="chevron-down" size={16} style={{ transform: 'rotate(-90deg)' }} /></span>
                  </button>
                </div>
                <div className="settings-group" data-section="data">
                  <div className="settings-title">Хранилище на телефоне</div>
                  <p className="muted small">Резервные копии и медиа (фото, голосовые, файлы до 12 МБ) хранятся на телефоне-сервере в зашифрованном виде. Вводить ничего не нужно.</p>
                  <button className="settings-row" onClick={checkPhone}><span>Проверить связь</span><span className="settings-value">{phoneBusy ? '…' : 'тест'}</span></button>
                  <button className="settings-row" onClick={makeBackup}><span>Сделать бэкап переписок</span><span className="settings-arrow"><Icon name="arrow-down" size={16} style={{ transform: 'rotate(180deg)' }} /></span></button>
                  <button className="settings-row" onClick={() => setDb((s) => ({ ...s, phoneAuto: !s.phoneAuto }))}><span>Авто-бэкап раз в сутки</span><span className="settings-value">{db.phoneAuto ? 'вкл' : 'выкл'}</span></button>
                  <button className="settings-row" onClick={() => setDb((s) => ({ ...s, phoneMedia: s.phoneMedia === false }))}><span>Копировать медиа на телефон</span><span className="settings-value">{db.phoneMedia === false ? 'выкл' : 'вкл'}</span></button>
                  <button className="settings-row" onClick={copyMediaToPhone}><span>Скопировать старые медиа</span><span className="settings-value">{phoneBusy ? '…' : 'из чатов'}</span></button>
                  <button className="settings-row" onClick={phoneStats}><span>Занято на телефоне</span><span className="settings-value">{phoneBusy ? '…' : 'посмотреть'}</span></button>
                  <button className="settings-row" onClick={openBackups}><span>Восстановить из бэкапа</span><span className="settings-value">выбрать</span></button>
                  {backups && (
                    backups.length === 0
                      ? <p className="muted small">Бэкапов пока нет.</p>
                      : backups.map((b) => (
                        <button key={b.key} className="settings-row" onClick={() => restoreBackup(b.key)}>
                          <span>{new Date(b.at || Date.now()).toLocaleString('ru-RU')}</span>
                          <span className="settings-value">{Math.max(1, Math.round((b.size || 0) / 1024))} КБ · восстановить</span>
                        </button>
                      ))
                  )}
                </div>
                <div className="settings-group" data-section="more">
                  <div className="settings-title">Приложение</div>
                  <div className="settings-row">
                    <span>Версия</span><span className="settings-value">{typeof __BUILD_TIME__ !== 'undefined' ? new Date(__BUILD_TIME__).toLocaleString('ru-RU') : '—'}{(typeof __BUILD_SHA__ !== 'undefined' && __BUILD_SHA__) ? ' · ' + __BUILD_SHA__.slice(0, 7) : ''}</span>
                  </div>
                  {updateInfo && (
                    <button className="settings-row" onClick={updateApp}>
                      <span>Доступно обновление</span>
                      <span className="settings-value" style={{ color: 'var(--accent)' }}>скачать</span>
                    </button>
                  )}
                  <button className="settings-row" onClick={() => checkUpdate(true)}>
                    <span>Проверить обновление</span><span className="settings-arrow"><Icon name="arrow-down" size={16} /></span>
                  </button>
                  <button className="settings-row" onClick={openChangelog}>
                    <span>Журнал обновлений</span><span className="settings-arrow"><Icon name="chevron-down" size={16} style={{ transform: 'rotate(-90deg)' }} /></span>
                  </button>
                </div>
                {pub === CREATOR && (
                  <div className="settings-group" data-section="more">
                    <div className="settings-title">Создатель</div>
                    <button className="settings-row" onClick={() => { setRatingEdits({}); setModal('creatorRatings') }}>
                      <span>Рейтинг шахмат</span><span className="settings-value">изменить</span>
                    </button>
                  </div>
                )}
                </div>
              </>
            )}

            {modal === 'sessions' && (
              <>
                <h3>Активные сеансы</h3>
                <p className="muted small">Устройства, с которых выполнен вход в этот аккаунт. Время активности обновляется автоматически.</p>
                {sessions.map((s) => (
                  <div key={s.id} className="settings-row session-row">
                    <span className="session-icon"><Icon name="phone" size={18} /></span>
                    <div className="session-meta">
                      <b>{s.name || 'Устройство'}</b>
                      <span className="muted small">{s.platform || 'Web'} · {sessionSeen(s.lastSeen)}</span>
                    </div>
                    {s.id === getDeviceId() ? <span className="tag">это устройство</span> : null}
                  </div>
                ))}
                {!sessionsBusy && !sessions.length ? <p className="muted small">Пока нет данных о сеансах.</p> : null}
                <button className="btn ghost wide" onClick={() => loadSessions(true)} disabled={sessionsBusy}>{sessionsBusy ? 'Обновляю…' : 'Обновить'}</button>
              </>
            )}

            {modal === 'chessInvite' && (
              <>
                <h3>{gameKind === 'chess' ? 'Пригласить в шахматы' : gameKind === 'ttt' ? 'Крестики-нолики' : 'Игра «Слова»'}</h3>
                <p className="muted small">{gameKind === 'chess' ? 'Выбери цвет и человека из своих чатов.' : 'Выбери человека из своих чатов.'}</p>
                {gameKind === 'chess' && (
                  <div className="color-chips">
                    <button className={'chip' + (chessColor === 'w' ? ' active' : '')} onClick={() => setChessColor('w')}>Белые</button>
                    <button className={'chip' + (chessColor === 'b' ? ' active' : '')} onClick={() => setChessColor('b')}>Чёрные</button>
                    <button className={'chip' + (chessColor === 'r' ? ' active' : '')} onClick={() => setChessColor('r')}>Случайно</button>
                  </div>
                )}
                {contacts.length === 0 ? (
                  <p className="muted small">Пока нет контактов — начни с кем-нибудь переписку.</p>
                ) : (
                  <div className="contact-pick">
                    {contacts.map(([p, n]) => (
                      <button key={p} className="contact-row" onClick={() => startByKind(p, n)}>
                        <Avatar av={db.avatars[p]} name={n} size={38} sk={db.sk} />
                        <span>{n}</span>
                        <Icon name="chevron-down" size={16} style={{ transform: 'rotate(-90deg)' }} />
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}

            {modal === 'themeEditor' && themeDraft && (() => {
              const prev = themePalette(themeDraft)
              const field = (label, key) => {
                const hex = /^#[0-9a-f]{6}$/i.test(themeDraft[key] || '') ? themeDraft[key] : '#000000'
                const rgb = hexToRgbArr(hex) || [0, 0, 0]
                const hsl = hexToHsl(hex) || { h: 0, s: 0, l: 0 }
                const setHex = (v) => setThemeDraft((d) => ({ ...d, [key]: v }))
                return (
                  <label className="te-field">
                    <span>{label}</span>
                    <span className="te-color">
                      <input type="color" value={hex} onChange={(e) => setHex(e.target.value)} />
                      {teColorMode === 'hex' ? (
                        <input
                          className="te-hex"
                          value={themeDraft[key] || ''}
                          maxLength={7}
                          spellCheck={false}
                          onChange={(e) => setHex(e.target.value.startsWith('#') ? e.target.value : '#' + e.target.value)}
                          onBlur={() => setHex(/^#[0-9a-f]{6}$/i.test(themeDraft[key] || '') ? themeDraft[key].toLowerCase() : '#000000')}
                        />
                      ) : teColorMode === 'rgb' ? (
                        <span className="te-nums">
                          {rgb.map((v, i) => (
                            <input
                              key={i}
                              type="number"
                              min="0"
                              max="255"
                              value={v}
                              onChange={(e) => {
                                const c = [...rgb]
                                c[i] = e.target.value === '' ? 0 : Math.max(0, Math.min(255, Number(e.target.value) || 0))
                                setHex(rgbToHex(c[0], c[1], c[2]))
                              }}
                            />
                          ))}
                        </span>
                      ) : (
                        <span className="te-nums">
                          <input type="number" min="0" max="360" value={hsl.h} onChange={(e) => setHex(hslToHex(e.target.value, hsl.s, hsl.l))} />
                          <input type="number" min="0" max="100" value={hsl.s} onChange={(e) => setHex(hslToHex(hsl.h, e.target.value, hsl.l))} />
                          <input type="number" min="0" max="100" value={hsl.l} onChange={(e) => setHex(hslToHex(hsl.h, hsl.s, e.target.value))} />
                        </span>
                      )}
                    </span>
                  </label>
                )
              }
              return (
                <>
                  <h3>Создать тему</h3>
                  <div className="te-preview" style={{ background: prev.vars['--app-bg'], color: prev.vars['--text'] }}>
                    <div className="te-prev-top" style={{ background: prev.vars['--top-bg'] }}>CornGram · <span style={{ color: prev.vars['--muted'] }}>предпросмотр</span></div>
                    <div className="te-prev-msg in" style={{ background: prev.vars['--bubble-in'] }}>Привет! Как тебе тема?</div>
                    <div className="te-prev-msg out" style={{ background: 'var(--accent)' }}>Выглядит отлично 🔥</div>
                    <div className="te-prev-input" style={{ background: prev.vars['--panel2'] }}>Сообщение…</div>
                  </div>
                  <label className="te-field">
                    <span>Название</span>
                    <input className="field" value={themeDraft.name} maxLength={24} onChange={(e) => setThemeDraft((d) => ({ ...d, name: e.target.value }))} />
                  </label>
                  <div className="te-mode seg">
                    <button className={teColorMode === 'hex' ? 'on' : ''} onClick={() => setTeColorMode('hex')}>HEX</button>
                    <button className={teColorMode === 'rgb' ? 'on' : ''} onClick={() => setTeColorMode('rgb')}>RGB</button>
                    <button className={teColorMode === 'hsl' ? 'on' : ''} onClick={() => setTeColorMode('hsl')}>HSL</button>
                  </div>
                  {field('Фон', 'bg')}
                  {field('Текст', 'ink')}
                  {field('Свечение 1', 'glow1')}
                  {field('Свечение 2', 'glow2')}
                  <div className="settings-row">
                    <span>Градиент фона</span>
                    <div className="seg">
                      <button className={!themeDraft.gradient ? 'on' : ''} onClick={() => setThemeDraft((d) => ({ ...d, gradient: false }))}>Нет</button>
                      <button className={themeDraft.gradient ? 'on' : ''} onClick={() => setThemeDraft((d) => ({ ...d, gradient: true }))}>Да</button>
                    </div>
                  </div>
                  {themeDraft.gradient ? (
                    <>
                      {field('Второй цвет', 'bg2')}
                      <div className="settings-row slider-row">
                        <span>Наклон · {themeDraft.angle ?? 165}°</span>
                        <input type="range" min="0" max="360" step="5" value={themeDraft.angle ?? 165} onChange={(e) => setThemeDraft((d) => ({ ...d, angle: Number(e.target.value) }))} />
                      </div>
                    </>
                  ) : null}
                  <div className="te-mode seg">
                    <button className={themeDraft.mode !== 'light' ? 'on' : ''} onClick={() => setThemeDraft((d) => ({ ...d, mode: 'dark' }))}>Тёмная</button>
                    <button className={themeDraft.mode === 'light' ? 'on' : ''} onClick={() => setThemeDraft((d) => ({ ...d, mode: 'light' }))}>Светлая</button>
                  </div>
                  <button className="btn wide" onClick={saveTheme}>Сохранить и применить</button>
                  <button className="btn ghost wide" onClick={exportTheme}>Экспорт темы в буфер</button>
                  <details className="te-more">
                    <summary>Импорт темы из JSON</summary>
                    <textarea className="field te-import" rows={4} spellCheck={false} placeholder='{"bg":"#0d1626","ink":"#eef4ff"}' value={teImport} onChange={(e) => setTeImport(e.target.value)} />
                    <button className="btn ghost wide" onClick={importTheme}>Загрузить в редактор</button>
                  </details>
                  <button className="btn ghost wide" onClick={() => { setThemeDraft(null); setModal(null) }}>Отмена</button>
                </>
              )
            })()}

            {modal === 'wallpaper' && (
              <>
                <h3>Обои чата</h3>
                <p className="muted small center">Градиенты и узоры или своё фото — как в Telegram.</p>
                <div className="wp-grid">
                  {WALLPAPERS.map((w) => {
                    const isCustom = w.id === 'custom'
                    return (
                      <button
                        key={w.id}
                        className={'wp-item wp-' + w.id + ((db.wallpaperId || 'default') === w.id ? ' active' : '')}
                        style={isCustom && db.wallpaperCustom ? { backgroundImage: `url(${db.wallpaperCustom})`, backgroundSize: 'cover', backgroundPosition: 'center' } : undefined}
                        onClick={() => {
                          if (isCustom && !db.wallpaperCustom) { wallpaperFileRef.current?.click(); return }
                          setDb((s) => ({ ...s, wallpaperId: w.id, wallpaper: true }))
                          setModal(null)
                        }}
                      >
                        <span className="wp-check">{w.name}</span>
                      </button>
                    )
                  })}
                </div>
                <div className="wp-actions">
                  <button className="btn ghost wide" onClick={() => wallpaperFileRef.current?.click()}>{db.wallpaperCustom ? 'Заменить своё фото' : 'Загрузить своё фото'}</button>
                  {db.wallpaperCustom ? (
                    <button className="btn ghost wide" onClick={() => setDb((s) => ({ ...s, wallpaperCustom: '', wallpaperId: s.wallpaperId === 'custom' ? 'default' : s.wallpaperId }))}>Удалить своё фото</button>
                  ) : null}
                </div>
                {db.wallpaperId === 'custom' && db.wallpaperCustom ? (
                  <div className="wp-dim">
                    <label className="label">Затемнение фото · {db.wallpaperDim || 0}%</label>
                    <input type="range" min="0" max="60" step="5" value={db.wallpaperDim || 0} onChange={(e) => setDb((s) => ({ ...s, wallpaperDim: Number(e.target.value) }))} />
                  </div>
                ) : null}
                <input ref={wallpaperFileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={uploadWallpaper} />
              </>
            )}

            {modal === 'chatWallpaper' && active && (() => {
              const cs = (db.chatStyles || {})[active.id] || {}
              const cur = cs.wallpaperId || db.wallpaperId || 'default'
              const curTheme = cs.theme || ''
              const patch = (p) => setDb((s) => ({ ...s, chatStyles: { ...(s.chatStyles || {}), [active.id]: { ...((s.chatStyles || {})[active.id] || {}), ...p } } }))
              const pick = (id) => {
                patch({ wallpaperId: id })
                setModal(null)
                flash('Обои чата обновлены')
              }
              return (
                <>
                  <h3>Обои чата</h3>
                  <p className="muted small center">{active.name}</p>
                  <div className="wp-grid">
                    {WALLPAPERS.filter((w) => w.id !== 'custom').map((w) => (
                      <button key={w.id} className={'wp-item wp-' + w.id + (cur === w.id ? ' active' : '')} onClick={() => pick(w.id)}>
                        <span className="wp-check">{w.name}</span>
                      </button>
                    ))}
                  </div>
                  <label className="label">Тема этого чата</label>
                  <div className="seg seg-wrap chat-theme-seg">
                    {CHAT_THEMES.map(([id, name]) => (
                      <button key={id || 'base'} className={curTheme === id ? 'on' : ''} onClick={() => { patch({ theme: id }); flash(id ? 'Тема чата: ' + name : 'Тема чата как в настройках') }}>{name}</button>
                    ))}
                  </div>
                  <button className="btn ghost wide" onClick={() => {
                    setDb((s) => {
                      const n = { ...(s.chatStyles || {}) }
                      delete n[active.id]
                      return { ...s, chatStyles: n }
                    })
                    setModal(null)
                    flash('Чат снова использует общие настройки')
                  }}>Как в настройках</button>
                </>
              )
            })()}

            {modal === 'appearanceIO' && (
              <>
                <h3>Импорт оформления</h3>
                <p className="muted small">Вставь JSON, который скопирован кнопкой «Экспорт вида» на другом устройстве.</p>
                <textarea className="field te-import" rows={7} spellCheck={false} value={styleIO} onChange={(e) => setStyleIO(e.target.value)} placeholder='{"theme":"dark", "accent":"blue"}' />
                <button className="btn wide" onClick={importLook} disabled={!styleIO.trim()}>Применить</button>
                <button className="btn ghost wide" onClick={() => setModal(null)}>Отмена</button>
              </>
            )}

            {modal === 'profileBg' && (
              <>
                <h3>Фон профиля</h3>
                <p className="muted small center">Градиентная обложка в профиле и в настройках.</p>
                <div className="cover-grid">
                  {PROFILE_COVERS.map(([id, name, css]) => (
                    <button
                      key={id || 'plain'}
                      className={'cover-item' + ((db.profileBg || '') === id ? ' active' : '') + (css ? '' : ' plain')}
                      style={css ? { backgroundImage: css } : undefined}
                      onClick={() => { setDb((s) => ({ ...s, profileBg: id })); setModal('settings') }}
                    >
                      <span>{name}</span>
                    </button>
                  ))}
                </div>
                <button className="btn ghost wide" onClick={() => setModal(null)}>Закрыть</button>
              </>
            )}

            {modal === 'creatorRatings' && (
              <>
                <h3>Рейтинг шахмат</h3>
                <p className="muted small">Рейтинг Elo для вас и соперников. Изменения применяются сразу.</p>
                <div className="rating-list">
                  {ratingRows.map(([p, n]) => (
                    <div key={p} className="settings-row rating-row">
                      <span className="rating-name">{p === pub ? (db.name || 'Я') : n}</span>
                      <input
                        className="field rating-input"
                        type="number"
                        inputMode="numeric"
                        value={ratingEdits[p] !== undefined ? ratingEdits[p] : String((db.ratings || {})[p] || 1200)}
                        onChange={(e) => setRatingEdits((x) => ({ ...x, [p]: e.target.value }))}
                      />
                    </div>
                  ))}
                </div>
                <button className="btn wide" onClick={saveCreatorRatings}>Сохранить</button>
              </>
            )}

            {modal === 'createChannel' && (
              <>
                <h3>Новый канал</h3>
                <input className="field" placeholder="Название канала" value={chatName} onChange={(e) => setChatName(e.target.value)} maxLength={48} autoFocus />
                <button className="btn wide" onClick={createChannel}>Создать канал</button>
                <p className="muted small">В канале публикует только автор. Подписчики читают. Ссылка-приглашение — в меню «⋯».</p>
              </>
            )}

            {modal === 'create' && (
              <>
                <h3>Новый чат</h3>
                <input className="field" placeholder="Название чата" value={chatName} onChange={(e) => setChatName(e.target.value)} maxLength={48} autoFocus />
                <button className="btn wide" onClick={createChat}>Создать</button>
                <p className="muted small">После создания откроется ссылка-приглашение — отправь её участникам.</p>
              </>
            )}

            {modal === 'join' && (
              <>
                <h3>Присоединиться</h3>
                <p className="muted small">Вставь ссылку-приглашение. Или просто открой её — чат добавится сам.</p>
                <textarea className="field mono" rows={3} placeholder="https://.../#j=..." value={joinInput} onChange={(e) => setJoinInput(e.target.value)} />
                <button className="btn wide" onClick={joinByLink}>Войти в чат</button>
                <button className="btn ghost wide" onClick={() => navigator.clipboard.readText().then((t) => setJoinInput(t)).catch(() => flash('Нет доступа к буферу'))}>Вставить из буфера</button>
              </>
            )}

            {modal === 'changelog' && (
              <>
                <h3>Журнал обновлений</h3>
                <p className="muted small">Что менялось в последних версиях CornGram.</p>
                <div className="log-list">
                  {(changelog || CHANGELOG).map((rel) => (
                    <div className="log-release" key={rel.v}>
                      <div className="log-head"><span className="log-ver">{rel.v}</span><span className="log-date">{rel.d}</span></div>
                      <ul className="log-items">
                        {(rel.items || []).map((it, i) => <li key={i}>{it}</li>)}
                      </ul>
                    </div>
                  ))}
                </div>
              </>
            )}

            {modal === 'chat' && active && (
              <>
                <h3>{active.name}</h3>
                <div className="member-count">{active.type === 'channel' ? 'канал · публикует автор' : `${members.length} участник(ов)`}</div>
                <button className="btn ghost wide" onClick={() => groupAvRef.current?.click()}>Сменить аватар группы</button>
                <label className="label">Ссылка-приглашение</label>
                <div className="copy-row">
                  <input className="field mono small" readOnly value={inviteLink(active)} onFocus={(e) => e.target.select()} />
                  <button className="btn small" onClick={() => copy(inviteLink(active))}>Копировать</button>
                </div>
                <button className="btn ghost wide" onClick={() => share(active)}>Поделиться ссылкой</button>
                <p className="muted small">Любой со ссылкой сможет читать и писать. Не публикуй её открыто.</p>

                <label className="label">Участники</label>
                <div className="members">
                  {members.map(([p, n]) => (
                    <div key={p} className="member-row">
                      <Avatar av={db.avatars[p]} name={n} size={34} sk={db.sk} />
                      <div className="member-name">{n}{p === pub ? ' (ты)' : ''}</div>
                      {p !== pub && <button className="btn tiny ghost" onClick={() => startDm(p, n)}>Написать</button>}
                    </div>
                  ))}
                </div>

                <label className="label">Пригласить знакомых</label>
                <div className="members">
                  {contacts.filter(([p]) => !memberMap.has(p)).map(([p, n]) => (
                    <div key={p} className="member-row">
                      <Avatar av={db.avatars[p]} name={n} size={34} sk={db.sk} />
                      <div className="member-name">{n}</div>
                      <button className="btn tiny" onClick={() => inviteMember(p, active)}>Пригласить</button>
                    </div>
                  ))}
                  {contacts.filter(([p]) => !memberMap.has(p)).length === 0 && (
                    <p className="muted small">Все знакомые уже здесь. Новых можно найти по @username.</p>
                  )}
                </div>

                <label className="label">Переименовать</label>
                <div className="copy-row">
                  <input className="field" value={chatName} onChange={(e) => setChatName(e.target.value)} maxLength={48} placeholder="Название" />
                  <button className="btn small ghost" onClick={renameChat}>ОК</button>
                </div>
                <button className="btn ghost wide" onClick={() => setModal('gallery')}>Медиа и файлы</button>
                <button className="btn ghost wide" onClick={() => setModal('chatWallpaper')}>Обои чата</button>
                <button className="btn ghost wide" onClick={() => { setSearchQuery(''); setModal('search') }}>Поиск по чату</button>
                <button className="btn danger wide" onClick={leaveChat}>Покинуть чат</button>
              </>
            )}

            {modal === 'chatdm' && active && (
              <>
                <h3>{active.name}</h3>
                <div className="member-count">личный чат · {short(active.peer)}</div>
                <button className="btn ghost wide" onClick={() => openUser(active.peer, active.name)}>Профиль</button>
                <button className="btn ghost wide" onClick={() => { setModal(null); startCall(true, active.peer, active.name) }}>Видеозвонок</button>
                <button className="btn ghost wide" onClick={() => { setSearchQuery(''); setModal('search') }}>Поиск по чату</button>
                <button className="btn ghost wide" onClick={() => setModal('gallery')}>Медиа и файлы</button>
                <button className="btn ghost wide" onClick={() => setModal('chatWallpaper')}>Обои чата</button>
                <label className="label">Имя собеседника</label>
                <div className="copy-row">
                  <input className="field" value={chatName} onChange={(e) => setChatName(e.target.value)} maxLength={48} />
                  <button className="btn small ghost" onClick={renameChat}>ОК</button>
                </div>
                <button className="btn danger wide" onClick={leaveChat}>Удалить переписку</button>
              </>
            )}

            {modal === 'profile' && (
              <>
                <h3>Профиль</h3>
                {profileCover ? <div className="profile-cover" style={{ backgroundImage: profileCover }} /> : null}
                <div className={'profile-row' + (profileCover ? ' with-cover' : '')}>
                  <Avatar av={db.avatar} name={db.name} size={64} sk={db.sk} />
                  <div>
                    <div className="profile-name">{db.name || 'Без имени'}{db.emojiStatus ? ' ' + db.emojiStatus : ''}</div>
                    <div className="muted small">{db.username ? '@' + db.username : 'без юзернейма'}</div>
                  </div>
                </div>
                <button className="btn ghost wide" onClick={() => avatarRef.current?.click()}>Сменить аватар</button>
                <label className="label">Имя</label>
                <input className="field" placeholder={db.name} value={nameInput} onChange={(e) => setNameInput(e.target.value)} maxLength={32} />
                <label className="label">@username</label>
                <input className="field" placeholder="username" value={unameInput} onChange={(e) => setUnameInput(e.target.value)} maxLength={21} />
                <p className="muted small">По юзернейму тебя найдут и смогут написать. Латиница, цифры, _</p>
                <button className="btn wide" onClick={saveProfile}>Сохранить профиль</button>

                <label className="label">Ключ доступа (вход на другом устройстве)</label>
                {showKey ? (
                  <div className="copy-row">
                    <input className="field mono small" readOnly value={nip19.nsecEncode(hexToBytes(db.sk))} onFocus={(e) => e.target.select()} />
                    <button className="btn small" onClick={() => copy(nip19.nsecEncode(hexToBytes(db.sk)))}>Копировать</button>
                  </div>
                ) : (
                  <button className="btn ghost wide" onClick={() => setShowKey(true)}>Показать ключ</button>
                )}
                <p className="muted small">Ключ = доступ к аккаунту. Сохрани его: после очистки браузера без ключа чаты не вернуть.</p>
                {db.login ? (db.recovery ? (
                  <p className="muted small">Код восстановления сохранён. Он нужен, если забудешь пароль.</p>
                ) : (
                  <button className="btn ghost wide" onClick={makeRecovery}>Создать код восстановления</button>
                )) : null}

                <div className="stats">
                  <div><span className="muted small">Чатов</span><b>{db.chats.length}</b></div>
                  <div><span className="muted small">Сообщений</span><b>{msgsCount}</b></div>
                  <div><span className="muted small">В очереди</span><b>{(db.outbox || []).length}</b></div>
                </div>
                <p className="muted small center">версия: {typeof __BUILD_TIME__ !== 'undefined' ? new Date(__BUILD_TIME__).toLocaleString('ru-RU') : '—'}</p>
                <button className="btn ghost wide" onClick={() => setDb((s) => ({ ...s, animations: s.animations === false }))}>
                  Анимации: {db.animations === false ? 'выкл' : 'вкл'}
                </button>
                <button className="btn danger wide" onClick={logout}>Выйти на этом устройстве</button>
              </>
            )}

            <button className="link" onClick={() => setModal(null)}>Закрыть</button>
          </div>
        </div>
      )}

      {editor && <PhotoEditor ed={editor} onCancel={() => setEditor(null)} onSend={sendEditor} />}

      {incoming && (
        <div className="call-screen">
          <div className="call-top">
            <div className="call-name">{incoming.name}</div>
            <div className="call-sub">{incoming.video ? 'входящий видеозвонок…' : 'входящий звонок…'}</div>
          </div>
          {!incoming.video && (
            <div className="call-center">
              <Avatar av={db.avatars[incoming.peer]} name={incoming.name} size={110} sk={db.sk} />
            </div>
          )}
          <div className="call-bottom">
            <button className="call-btn decline" onClick={declineCall}><Icon name="phone-off" size={26} /></button>
            <button className="call-btn accept" onClick={acceptCall}>{incoming.video ? <Icon name="video" size={26} /> : <Icon name="phone" size={26} />}</button>
          </div>
        </div>
      )}

      {call && (
        <div className={`call-screen ${call.video ? 'video' : ''}`}>
          {call.video && remoteStream && (
            <video className="call-remote" ref={(el) => { if (el) { el.srcObject = remoteStream; el.play().catch(() => {}) } }} autoPlay playsInline />
          )}
          {call.video && (
            <video className="call-local" ref={(el) => { if (el && localStreamRef.current) { el.srcObject = localStreamRef.current; el.play().catch(() => {}) } }} autoPlay muted playsInline />
          )}
          <div className="call-top">
            <div className="call-name">{call.name}</div>
            <div className="call-sub">{call.state === 'outgoing' ? 'вызов…' : call.conn && call.conn !== 'connected' ? 'соединение…' : mmss(callSec)}</div>
          </div>
          {!call.video && (
            <div className="call-center">
              <Avatar av={db.avatars[call.peer]} name={call.name} size={110} sk={db.sk} />
            </div>
          )}
          <div className="call-bottom">
            <button className="call-btn ghost" onClick={toggleVideo} title={call.video ? 'Выключить камеру' : 'Включить камеру'}>{call.video ? <Icon name="video-off" size={24} /> : <Icon name="video" size={24} />}</button>
            {call.video && <button className="call-btn ghost" onClick={flipCamera}><Icon name="flip" size={24} /></button>}
            <button className="call-btn ghost" onClick={toggleMute}>{call.muted ? <Icon name="mic-off" size={24} /> : <Icon name="mic" size={24} />}</button>
            <button className="call-btn decline" onClick={endCall}><Icon name="phone-off" size={26} /></button>
          </div>
        </div>
      )}

      {vnote && (
        <div className="call-overlay">
          <div className="call-card">
            <div className="videonote big">
              {vnote.blob ? <VnotePreview src={vnote.url} /> : <VnotePreview stream={vnoteStreamRef.current} />}
            </div>
            <p className="muted">{vnote.blob ? `Кружок · ${mmss(vnote.dur || 0)}` : `Запись · ${mmss(vnoteSec)}`}</p>
            {vnote.blob ? (
              <div className="call-actions">
                <button className="call-btn decline" onClick={() => setVnote(null)}><Icon name="close" size={26} /></button>
                <button className="call-btn accept" onClick={sendVnote}><Icon name="send" size={24} /></button>
              </div>
            ) : (
              <div className="call-actions">
                <button className="call-btn decline" onClick={cancelVnote}><Icon name="close" size={26} /></button>
                <button className="call-btn accept" onClick={stopVnote}><Icon name="stop" size={24} /></button>
              </div>
            )}
          </div>
        </div>
      )}

      {openGame && (openGame.type === 'ttt'
        ? <TicTacToe key={openGame.id} game={openGame} onMove={(cell) => makeTttMove(openGame, cell)} onClose={() => setChessId(null)} />
        : openGame.type === 'words'
          ? <Words key={openGame.id} game={openGame} me={pub} onSend={(w) => sendWord(openGame, w)} onEnd={() => endWords(openGame)} onClose={() => setChessId(null)} />
          : (
            <ChessBoard
              key={openGame.id}
              game={{ ...openGame, myName: db.name || 'Вы', myRating, oppRating: ratingOf(openGame), evalShare: evalById[openGame.id]?.share, evalCp: evalById[openGame.id]?.cp, evalBusy: evalById[openGame.id]?.busy }}
              onMove={(mv) => makeChessMove(openGame, mv)}
              onResign={() => resignChess(openGame)}
              onDraw={(a) => drawChess(openGame, a)}
              onClose={() => setChessId(null)}
            />
          ))}

      {stickerOpen && (
        <div className="overlay" onClick={(e) => { if (e.target === e.currentTarget) setStickerOpen(false) }}>
          <div className="sheet">
            <h3>Стикеры</h3>
            <div className="sticker-tabs">
              <button className={'chip' + (stickerTab === 'emoji' ? ' active' : '')} onClick={() => { setStickerTab('emoji'); sfx('tap') }}>Смайлы</button>
              {(db.stickerPacks || []).map((pk) => (
                <button key={pk.id} className={'chip' + (stickerTab === pk.id ? ' active' : '')} onClick={() => { setStickerTab(pk.id); sfx('tap') }}>{pk.name}</button>
              ))}
              <button className={'chip' + (stickerTab === 'new' ? ' active' : '')} onClick={() => { setStickerTab('new'); sfx('tap') }}><Icon name="plus" size={15} /> Набор</button>
            </div>

            {stickerTab === 'emoji' && (
              <div className="sticker-grid">
                {STICKERS.map((e) => <button key={e} className="sticker-btn" onClick={() => sendSticker(e)}>{e}</button>)}
              </div>
            )}

            {stickerTab === 'new' && (
              <>
                <label className="label">Название набора</label>
                <input className="field" placeholder="Мой набор" value={packName} onChange={(e) => setPackName(e.target.value)} maxLength={40} />
                <button className="btn wide" onClick={() => packInputRef.current?.click()}><Icon name="image" size={18} /> Выбрать картинки</button>
                <p className="muted small">Выбери несколько картинок — они станут стикерами. Потом можно скопировать ссылку и поделиться набором.</p>
                <label className="label">Добавить чужой набор по ссылке</label>
                <div className="copy-row">
                  <input className="field mono small" placeholder="#pack=…" value={packLinkInput} onChange={(e) => setPackLinkInput(e.target.value)} />
                  <button className="btn small" onClick={() => addPackByLink(packLinkInput)}>Добавить</button>
                </div>
              </>
            )}

            {(() => {
              const pk = (db.stickerPacks || []).find((p) => p.id === stickerTab)
              if (!pk) return null
              return (
                <div className="pack-block">
                  <div className="pack-head">
                    <span className="pack-name">{pk.name}</span>
                    <span className="muted small">{pk.stickers.length} шт.</span>
                    <button className="icon" title="Скопировать ссылку" onClick={() => { copy(packLink(pk)); flash('Ссылка скопирована') }}><Icon name="forward" size={16} /></button>
                    <button className="icon" title="Удалить набор" onClick={() => { removePack(pk.id); setStickerTab('emoji') }}><Icon name="trash" size={16} /></button>
                  </div>
                  <div className="sticker-grid">
                    {pk.stickers.map((st, i) => <PackSticker key={i} st={st} sk={db.sk} onClick={() => sendPackSticker(st)} />)}
                  </div>
                </div>
              )
            })()}

            <button className="link" onClick={() => setStickerOpen(false)}>Закрыть</button>
          </div>
        </div>
      )}

      {sheetChat && (
        <div className="overlay" onClick={(e) => { if (e.target === e.currentTarget) setSheetChat(null) }}>
          <div className="sheet">
            <h3>{sheetChat.name}</h3>
            <button className="btn ghost wide" onClick={() => { if (isDm(sheetChat)) { openUser(sheetChat.peer, sheetChat.name) } else { setChatName(sheetChat.name); setModal(sheetChat.type === 'saved' ? 'chatsaved' : 'chat') } setSheetChat(null) }}>
              {isDm(sheetChat) ? 'Профиль' : 'Информация о чате'}
            </button>
            <button className="btn ghost wide" onClick={() => setChatFlag(sheetChat, 'pinned')}>{sheetChat.pinned ? 'Открепить' : 'Закрепить'}</button>
            <button className="btn ghost wide" onClick={() => setChatFlag(sheetChat, 'muted')}>{sheetChat.muted ? 'Включить звук' : 'Без звука'}</button>
            <button className="btn ghost wide" onClick={() => clearHistory(sheetChat)}>Очистить историю</button>
            <button className="btn ghost wide" onClick={() => setChatFlag(sheetChat, 'archived')}>{sheetChat.archived ? 'Вернуть из архива' : 'В архив'}</button>
            <button className="btn danger wide" onClick={() => deleteChat(sheetChat)}>Удалить чат</button>
            <button className="link" onClick={() => setSheetChat(null)}>Отмена</button>
          </div>
        </div>
      )}

      {sheet && (
        <div className="overlay" onClick={(e) => { if (e.target === e.currentTarget) setSheet(null) }}>
          <div className="sheet">
            <div className="react-row">
              {['👍', '❤️', '😂', '🔥', '😮', '😢', '🎉', '💯', '👏', '🤔'].map((e) => (
                <button key={e} className="react-btn" onClick={() => { react(sheet, e); setSheet(null) }}>{e}</button>
              ))}
            </div>
            <button className="btn ghost wide" onClick={() => { setReplyTo(sheet); setSheet(null) }}>Ответить</button>
            {sheet.pub !== pub && <button className="btn ghost wide" onClick={() => { openUser(sheet.pub, sheet.n); setSheet(null) }}>Профиль</button>}
            <button className="btn ghost wide" onClick={() => { setForwarding(sheet); setSheet(null); setModal('forward') }}>Переслать</button>
            {sheet.x ? <button className="btn ghost wide" onClick={() => translateMsg(sheet)}>Перевести</button> : null}
            {(sheet.a || []).some((x) => x.kind === 'voice' || x.kind === 'videonote') ? <button className="btn ghost wide" onClick={() => transcribeMsg(sheet)}>Расшифровать</button> : null}
            {sheet.a?.[0]?.kind === 'photo' && (
              <button className="btn ghost wide" onClick={() => { sendRaw({ n: db.name || '', u: db.username || '', ts: Date.now(), i: randomId(6), a: [{ ...sheet.a[0], kind: 'sticker' }] }); setSheet(null) }}>Сделать стикером</button>
            )}
            {sheet.pub === pub && sheet.x ? (
              <button className="btn ghost wide" onClick={() => { setEditing(sheet); setDraft(sheet.x || ''); setSheet(null) }}>Изменить</button>
            ) : null}
            <button className="btn ghost wide" onClick={() => pinMsg(sheet)}>Закрепить</button>
            <button className="btn ghost wide" onClick={() => deleteMsg(sheet)}>Удалить у всех</button>
            <button className="btn ghost wide" onClick={() => { copy(sheet.x || 'Сообщение'); setSheet(null) }}>Копировать текст</button>
            <button className="link" onClick={() => setSheet(null)}>Отмена</button>
          </div>
        </div>
      )}

      {videoEdit && <VideoEditor v={videoEdit} onCancel={() => setVideoEdit(null)} onSend={sendVideoEdit} />}
      {cameraOpen && (
        <Camera
          onClose={() => setCameraOpen(false)}
          onShot={(blob) => {
            const file = new File([blob], 'photo.jpg', { type: 'image/jpeg' })
            setCameraOpen(false)
            setEditor({ file, url: URL.createObjectURL(file), rot: 0, filter: 'none', caption: '' })
          }}
        />
      )}

      {galleryOpen && (
        <div className="overlay" onClick={(e) => { if (e.target === e.currentTarget) setGalleryOpen(false) }}>
          <div className="sheet gallery-sheet">
            <h3>Галерея</h3>
            {galleryLoading ? (
              <div className="gal-loading"><span className="spinner" /> Загружаю…</div>
            ) : galleryItems.length ? (
              <div className="gal-grid" ref={galGridRef} onScroll={(e) => { const el = e.currentTarget; if (el.scrollHeight - el.scrollTop - el.clientHeight < 400) setGalVisible((v) => Math.min(v + 60, galleryItems.length)) }}>
                {galleryItems.slice(0, galVisible).map((it) => {
                  const sel = gallerySel.includes(it.uri)
                  return (
                    <button key={it.uri} className={'gal-item' + (sel ? ' sel' : '')} style={{ height: galTile }} onClick={() => toggleGal(it.uri)}>
                      {it.thumbSrc
                        ? <img src={it.thumbSrc} alt="" loading="lazy" />
                        : it.kind === 'video'
                          ? <span className="gal-ph"><Icon name="video" size={22} /></span>
                          : <img src={it.uriSrc} alt="" loading="lazy" />}
                      {it.kind === 'video' && <span className="gal-dur"><Icon name="play" size={11} /> {mmss(Math.round((it.duration || 0) / 1000))}</span>}
                      {sel && <span className="gal-check"><Icon name="check" size={14} /></span>}
                    </button>
                  )
                })}
              </div>
            ) : (
              <p className="muted small center">Нет фото и видео — разреши доступ к галерее в настройках телефона.</p>
            )}
            <div className="gal-actions">
              <button className="btn ghost" onClick={() => { setGallerySel([]); setGalleryOpen(false) }}>Отмена</button>
              <button className="btn" disabled={!gallerySel.length} onClick={sendFromGallery}>Отправить{gallerySel.length ? ' (' + gallerySel.length + ')' : ''}</button>
            </div>
          </div>
        </div>
      )}

      {alarmDraft && (
        <div className="overlay alarm-editor-ov" onClick={(e) => { if (e.target === e.currentTarget) setAlarmDraft(null) }}>
          <div className="sheet alarm-editor">
            <div className="alarm-editor-head">
              <h3 style={{ margin: 0 }}>Свой будильник</h3>
              <button className="icon" onClick={() => setAlarmDraft(null)}><Icon name="close" size={20} /></button>
            </div>
            <div className="alarm-editor-time">
              <input type="time" value={alarmDraft.time} onChange={(e) => setAlarmDraft((s) => ({ ...s, time: e.target.value || '07:00' }))} />
            </div>
            <input className="field" maxLength="40" placeholder="Название" value={alarmDraft.title} onChange={(e) => setAlarmDraft((s) => ({ ...s, title: e.target.value }))} />
            <input className="field" maxLength="160" placeholder="Текст пробуждения" value={alarmDraft.text || ''} onChange={(e) => setAlarmDraft((s) => ({ ...s, text: e.target.value }))} />
            <input className="field" maxLength="160" placeholder="Голосовое обращение" value={alarmDraft.voice || ''} onChange={(e) => setAlarmDraft((s) => ({ ...s, voice: e.target.value }))} />
            <div className="alarm-days">
              {[1, 2, 3, 4, 5, 6, 0].map((wd) => (
                <button
                  key={wd}
                  className={'alarm-day' + (alarmDraft.days.includes(wd) ? ' on' : '')}
                  onClick={() => setAlarmDraft((s) => ({ ...s, days: s.days.includes(wd) ? s.days.filter((d) => d !== wd) : [...s.days, wd] }))}
                >{ALARM_WEEK[wd]}</button>
              ))}
            </div>
            <div className="alarm-chips">
              {ALARM_MELODIES.map(([id, name]) => (
                <button key={id} className={'chip' + (alarmDraft.melody === id ? ' active' : '')} onClick={() => setAlarmDraft((s) => ({ ...s, melody: id }))}>{name}</button>
              ))}
            </div>
            <div className="settings-row column">
              <span>Громкость · {alarmDraft.volume}%</span>
              <input type="range" min="10" max="100" step="5" value={alarmDraft.volume} onChange={(e) => setAlarmDraft((s) => ({ ...s, volume: Number(e.target.value) }))} />
            </div>
            <div className="settings-row column">
              <span>Длительность · {alarmDraft.duration} с</span>
              <input type="range" min="5" max="300" step="5" value={alarmDraft.duration} onChange={(e) => setAlarmDraft((s) => ({ ...s, duration: Number(e.target.value) }))} />
            </div>
            <div className="settings-row column">
              <span>Повторных сигналов · {alarmDraft.repeats}</span>
              <input type="range" min="0" max="5" step="1" value={alarmDraft.repeats} onChange={(e) => setAlarmDraft((s) => ({ ...s, repeats: Number(e.target.value) }))} />
            </div>
            <div className="settings-row column">
              <span>Интервал · {alarmDraft.gap} мин</span>
              <input type="range" min="1" max="30" step="1" value={alarmDraft.gap} onChange={(e) => setAlarmDraft((s) => ({ ...s, gap: Number(e.target.value) }))} />
            </div>
            <div className="settings-row column">
              <span>Отложить · {alarmDraft.snooze ? alarmDraft.snooze + ' мин' : 'выкл'}</span>
              <input type="range" min="0" max="30" step="1" value={alarmDraft.snooze} onChange={(e) => setAlarmDraft((s) => ({ ...s, snooze: Number(e.target.value) }))} />
            </div>
            <div className="settings-title">Задания</div>
            <button className="settings-row" onClick={() => setAlarmDraft((s) => ({ ...s, tasks: { ...s.tasks, math: !s.tasks.math } }))}>
              <span>Математика</span><span className="settings-value">{alarmDraft.tasks.math ? 'вкл' : 'выкл'}</span>
            </button>
            <button className="settings-row" onClick={() => setAlarmDraft((s) => ({ ...s, tasks: { ...s.tasks, memory: !s.tasks.memory } }))}>
              <span>Память</span><span className="settings-value">{alarmDraft.tasks.memory ? 'вкл' : 'выкл'}</span>
            </button>
            <button className="settings-row" onClick={() => setAlarmDraft((s) => ({ ...s, tasks: { ...s.tasks, logic: !s.tasks.logic } }))}>
              <span>Логика</span><span className="settings-value">{alarmDraft.tasks.logic ? 'вкл' : 'выкл'}</span>
            </button>
            <button className="settings-row" onClick={() => setAlarmDraft((s) => ({ ...s, tasks: { ...s.tasks, typing: !s.tasks.typing } }))}>
              <span>Напечатать фразу</span><span className="settings-value">{alarmDraft.tasks.typing ? 'вкл' : 'выкл'}</span>
            </button>
            <button className="settings-row" onClick={() => setAlarmDraft((s) => ({ ...s, tasks: { ...s.tasks, random: !s.tasks.random } }))}>
              <span>Случайное задание</span><span className="settings-value">{alarmDraft.tasks.random ? 'вкл' : 'выкл'}</span>
            </button>
            <div className="row-buttons">
              <button className="btn ghost" onClick={() => setAlarmDraft(null)}>Отмена</button>
              <button className="btn" onClick={saveCustomDraft}>Сохранить</button>
            </div>
          </div>
        </div>
      )}

      {vnZoom && <VnZoom at={vnZoom.at} rect={vnZoom.rect} sk={db.sk} onClose={() => setVnZoom(null)} />}

      {viewer && (
        <div className="viewer" onClick={() => setViewer('')}>
          <img src={viewer} alt="" />
          <button className="viewer-close" onClick={() => setViewer('')}><Icon name="close" size={22} /></button>
        </div>
      )}

      {storyGroup && storyView && (
        <StoryViewer
          group={storyGroup}
          myPub={pub}
          sk={db.sk}
          startId={storyView.id}
          seen={db.storySeen || {}}
          onClose={() => setStoryView(null)}
          onSeen={markStorySeen}
          onDelete={deleteStory}
          onReply={replyToStory}
        />
      )}
      {storyCompose && (
        <StoryComposer
          state={storyCompose}
          busy={storyBusy}
          onClose={() => {
            try { URL.revokeObjectURL(storyCompose.url) } catch {}
            setStoryCompose(null)
          }}
          onPick={() => storyFileRef.current?.click()}
          onChange={(patch) => setStoryCompose((s) => (s ? { ...s, ...patch } : s))}
          onPublish={publishStory}
        />
      )}
      <input ref={storyFileRef} type="file" accept="image/*,video/*" hidden onChange={onPickStory} />

      {fx ? (
        <div className={'fx-rain fx-' + fx.t} key={fx.k}>
          {Array.from({ length: 20 }).map((_, i) => (
            <span key={i} style={{ left: (i * 5.1) + '%', animationDelay: (i * 0.11) + 's', fontSize: (22 + (i % 4) * 9) + 'px', animationDuration: (2.2 + (i % 3) * 0.5) + 's' }}>
              {fx.t === 'corn' ? '🌽' : fx.t === 'party' ? '🎉' : fx.t === 'stars' ? '✨' : '❤️'}
            </span>
          ))}
        </div>
      ) : null}
      {alarmRing && (
        <div className="alarm-overlay">
          <AlarmRing
            ring={alarmRing}
            onDismiss={() => stopAlarm('dismiss')}
            onSnooze={(min) => snoozeAlarm(min)}
            onEmergency={() => stopAlarm('emergency')}
          />
        </div>
      )}
      {maint ? <div className="maint-banner"><Icon name="alert" size={15} /> <span>{maint}</span></div> : null}
      {busy && <div className="busy"><span className="spinner" /> {busy}</div>}
      {toast && <div className="toast" style={{ bottom: `calc(${view === 'chat' ? 76 : tab === 'music' ? 200 : tab === 'watch' ? 84 : 66}px + var(--safe-b))` }}>{toast}</div>}
    </div>
  )
}

