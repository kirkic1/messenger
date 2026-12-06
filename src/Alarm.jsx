import React, { useEffect, useMemo, useRef, useState } from 'react'
import Icon from './Icons.jsx'
import { ALARM_WEEK_LONG, lessonText, fmtTime } from './alarmCore.js'

// ---- task generators ------------------------------------------------------
const rnd = (n) => Math.floor(Math.random() * n)
const shuffle = (arr) => {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]] }
  return a
}

function mathTask(difficulty, count) {
  return Array.from({ length: count }, () => {
    let a, b, op, ans
    if (difficulty === 'easy') {
      op = ['+', '-', '×'][rnd(3)]
      a = 2 + rnd(9); b = 2 + rnd(9)
      if (op === '-' && b > a) [a, b] = [b, a]
      ans = op === '+' ? a + b : op === '-' ? a - b : a * b
      return { q: `${a} ${op} ${b}`, a: String(ans) }
    }
    if (difficulty === 'medium') {
      op = ['+', '-', '×'][rnd(3)]
      a = 12 + rnd(28); b = 3 + rnd(12)
      if (op === '×') { a = 3 + rnd(9); b = 3 + rnd(9) }
      ans = op === '+' ? a + b : op === '-' ? a - b : a * b
      return { q: `${a} ${op} ${b}`, a: String(ans) }
    }
    op = ['×', '÷'][rnd(2)]
    if (op === '×') { a = 12 + rnd(9); b = 3 + rnd(7) }
    else { b = 3 + rnd(9); ans = 3 + rnd(11); a = b * ans }
    const res = op === '×' ? a * b : a / b
    return { q: `${a} ${op} ${b}`, a: String(res) }
  })
}

const LOGIC = [
  { q: 'Что тяжелее: килограмм ваты или килограмм железа?', o: ['Вата', 'Железо', 'Одинаково'], a: 2 },
  { q: 'Продолжи: 2, 4, 8, 16, …', o: ['24', '32', '20'], a: 1 },
  { q: 'Сколько месяцев в году имеют 28 дней?', o: ['Один', 'Все', 'Два'], a: 1 },
  { q: 'У Маши было 5 яблок. Два она отдала. Сколько осталось?', o: ['3', '2', '5'], a: 0 },
  { q: 'Если вчера был вторник, какой день будет послезавтра?', o: ['Пятница', 'Четверг', 'Суббота'], a: 0 },
  { q: 'Что идёт, не двигаясь с места?', o: ['Часы', 'Ветер', 'Река'], a: 0 },
  { q: 'Найди лишнее: круг, квадрат, треугольник, куб', o: ['Круг', 'Куб', 'Квадрат'], a: 1 },
  { q: 'Сколько будет половина от половины 100?', o: ['25', '50', '75'], a: 0 }
]

const digits = (n) => Array.from({ length: n }, () => String(rnd(10)))

const WMO = (c) => {
  if (c === 0) return ['Ясно', '☀️']
  if (c <= 2) return ['Малооблачно', '🌤']
  if (c === 3) return ['Облачно', '☁️']
  if (c <= 48) return ['Туман', '🌫']
  if (c <= 57) return ['Морось', '🌦']
  if (c <= 67) return ['Дождь', '🌧']
  if (c <= 77) return ['Снег', '🌨']
  if (c <= 82) return ['Ливень', '🌧']
  if (c <= 86) return ['Снегопад', '🌨']
  return ['Гроза', '⛈']
}

function useWeather(on) {
  const [wx, setWx] = useState(null)
  useEffect(() => {
    if (!on) return
    let dead = false
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 7000)
    fetch('https://api.open-meteo.com/v1/forecast?latitude=55.15&longitude=65.53&current=temperature_2m,weather_code&timezone=auto', { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('wx'))))
      .then((d) => { if (!dead && d && d.current) setWx({ t: Math.round(d.current.temperature_2m), code: d.current.weather_code }) })
      .catch(() => {})
      .finally(() => clearTimeout(timer))
    return () => { dead = true; clearTimeout(timer); ctrl.abort() }
  }, [on])
  return wx
}

export function AlarmRing({ ring, onDismiss, onSnooze, onEmergency }) {
  const t = ring.tasks || {}
  const all = []
  if (t.math) all.push('math')
  if (t.memory) all.push('memory')
  if (t.logic) all.push('logic')
  if (t.typing) all.push('typing')
  // Optional "random task": show exactly one of the enabled tasks so the wake-up
  // does not feel identical every morning.
  const [enabled] = useState(() => (t.random && all.length > 1 ? [all[rnd(all.length)]] : all))

  const [now, setNow] = useState(Date.now())
  useEffect(() => { const iv = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(iv) }, [])

  const [problems, setProblems] = useState(() => mathTask(t.difficulty || 'easy', t.count || 2))
  const [answers, setAnswers] = useState({})
  const [mathOk, setMathOk] = useState(false)

  const [logic] = useState(() => LOGIC[rnd(LOGIC.length)])
  const [logicPick, setLogicPick] = useState(-1)
  const [logicOk, setLogicOk] = useState(false)

  const [seq] = useState(() => digits(t.memoryLength || 5))
  const [memPhase, setMemPhase] = useState(enabled.includes('memory') ? 'show' : 'done')
  const [memLeft, setMemLeft] = useState(4)
  const [memInput, setMemInput] = useState('')
  const [memErr, setMemErr] = useState(false)
  const [memOk, setMemOk] = useState(false)

  const phrase = useMemo(() => (t.typingText || 'Я проснулся и готов к парам').trim(), [t.typingText])
  const [typed, setTyped] = useState('')
  const [typeOk, setTypeOk] = useState(false)

  const [emergencyHold, setEmergencyHold] = useState(0)
  const holdRef = useRef(null)

  useEffect(() => {
    if (memPhase !== 'show') return
    if (memLeft <= 0) { setMemPhase('input'); return }
    const id = setTimeout(() => setMemLeft((x) => x - 1), 1000)
    return () => clearTimeout(id)
  }, [memPhase, memLeft])

  const wx = useWeather(ring.weather)
  const txt = lessonText(ring)
  const solved = enabled.every((k) => (k === 'math' ? mathOk : k === 'logic' ? logicOk : k === 'memory' ? memOk : typeOk))
  const noTasks = enabled.length === 0

  const checkMath = () => {
    const ok = problems.every((p, i) => String(answers[i] ?? '').trim() === p.a)
    if (ok) setMathOk(true)
    else {
      setAnswers({})
      setProblems(mathTask(t.difficulty || 'easy', t.count || 2))
    }
  }
  const checkMemory = () => {
    if (memInput.replace(/\s/g, '') === seq.join('')) { setMemOk(true); setMemPhase('done') }
    else { setMemErr(true); setMemPhase('show'); setMemLeft(4); setMemInput('') }
  }
  const checkTyping = () => {
    const norm = (s) => s.trim().replace(/\s+/g, ' ').toLowerCase()
    if (norm(typed) === norm(phrase)) setTypeOk(true)
  }

  const startHold = () => {
    if (!ring.emergency) return
    if (holdRef.current) return
    holdRef.current = setInterval(() => {
      setEmergencyHold((v) => {
        const n = v + 4
        if (n >= 100) {
          clearInterval(holdRef.current)
          holdRef.current = null
          onEmergency && onEmergency()
          return 100
        }
        return n
      })
    }, 100)
  }
  const stopHold = () => {
    if (holdRef.current) clearInterval(holdRef.current)
    holdRef.current = null
    setEmergencyHold(0)
  }
  useEffect(() => () => { if (holdRef.current) clearInterval(holdRef.current) }, [])

  const dateLabel = ring.dateLabel || new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })

  return (
    <div className={'alarm-ring' + (ring.brightness ? ' bright' : '')}>
      {ring.brightness ? <div className="alarm-bright" /> : null}
      <div className="alarm-top">
        <span className="alarm-chip">{ring.smart ? 'Умный будильник' : 'Будильник'}</span>
        <span className="alarm-chip soft">{dateLabel}</span>
      </div>

      <div className="alarm-clock">{fmtTime(now)}</div>
      <div className="alarm-sub">
        {ring.lessonTime ? <>Первая пара в <b>{ring.lessonTime}</b>{ring.lessonTitle ? ' · ' + ring.lessonTitle : ''}</> : null}
        {wx ? <span className="alarm-wx">{WMO(wx.code)[1]} {wx.t}°C · {WMO(wx.code)[0]}</span> : null}
      </div>

      <div className="alarm-hero">
        <div className="alarm-title">{txt.title}</div>
        <p className="alarm-text">{txt.text}</p>
        <div className="alarm-note">Пробуждение в {fmtTime(ring.at)}{ring.group ? ' · ' + ring.group : ''}</div>
      </div>

      {noTasks ? (
        <p className="alarm-ready">Заданий нет — можно просто отключить.</p>
      ) : (
        <div className="alarm-tasks">
          <div className="alarm-tasks-head">Чтобы отключить, выполни задания</div>

          {enabled.includes('math') ? (
            <div className={'alarm-task' + (mathOk ? ' done' : '')}>
              <div className="at-head"><span>🧮 Математика</span>{mathOk ? <span className="at-ok">готово</span> : null}</div>
              {mathOk ? null : (
                <>
                  {problems.map((p, i) => (
                    <label key={i} className="at-row">
                      <span className="at-q">{p.q} =</span>
                      <input
                        className="at-input"
                        inputMode="numeric"
                        value={answers[i] ?? ''}
                        onChange={(e) => setAnswers((s) => ({ ...s, [i]: e.target.value.replace(/[^\d-]/g, '') }))}
                        placeholder="?"
                      />
                    </label>
                  ))}
                  <button className="btn small wide" onClick={checkMath}>Проверить</button>
                </>
              )}
            </div>
          ) : null}

          {enabled.includes('logic') ? (
            <div className={'alarm-task' + (logicOk ? ' done' : '')}>
              <div className="at-head"><span>🧩 Логика</span>{logicOk ? <span className="at-ok">готово</span> : null}</div>
              {logicOk ? null : (
                <>
                  <div className="at-q logic">{logic.q}</div>
                  <div className="at-options">
                    {logic.o.map((o, i) => (
                      <button
                        key={i}
                        className={'chip' + (logicPick === i ? ' active' : '')}
                        onClick={() => {
                          setLogicPick(i)
                          if (i === logic.a) setLogicOk(true)
                        }}
                      >{o}</button>
                    ))}
                  </div>
                </>
              )}
            </div>
          ) : null}

          {enabled.includes('memory') ? (
            <div className={'alarm-task' + (memOk ? ' done' : '')}>
              <div className="at-head"><span>🧠 Память</span>{memOk ? <span className="at-ok">готово</span> : null}</div>
              {memOk ? null : memPhase === 'show' ? (
                <div className="at-mem">
                  <div className="at-seq">{seq.map((d, i) => <span key={i}>{d}</span>)}</div>
                  <div className="muted small">Запомни и введи через {memLeft || 0} с</div>
                </div>
              ) : (
                <div className="at-mem">
                  <input
                    className="at-input wide"
                    inputMode="numeric"
                    value={memInput}
                    onChange={(e) => { setMemInput(e.target.value.replace(/\D/g, '').slice(0, seq.length)); setMemErr(false) }}
                    placeholder={'Введи ' + seq.length + ' цифр'}
                  />
                  {memErr ? <div className="at-err">Не то. Посмотри ещё раз.</div> : null}
                  <button className="btn small wide" onClick={checkMemory}>Проверить</button>
                </div>
              )}
            </div>
          ) : null}

          {enabled.includes('typing') ? (
            <div className={'alarm-task' + (typeOk ? ' done' : '')}>
              <div className="at-head"><span>⌨️ Текст</span>{typeOk ? <span className="at-ok">готово</span> : null}</div>
              {typeOk ? null : (
                <>
                  <div className="at-phrase">{phrase}</div>
                  <input
                    className="at-input wide"
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    placeholder="Напечатай фразу"
                    spellCheck={false}
                    autoCapitalize="none"
                  />
                  <button className="btn small wide" onClick={checkTyping}>Проверить</button>
                </>
              )}
            </div>
          ) : null}
        </div>
      )}

      <div className="alarm-actions">
        <button className="alarm-dismiss" disabled={!solved} onClick={() => onDismiss && onDismiss()}>
          <Icon name="check" size={20} /> {solved ? 'Отключить' : 'Сначала задания'}
        </button>
        {ring.snooze > 0 ? (
          <button className="alarm-snooze" onClick={() => onSnooze && onSnooze(ring.snooze)}>
            Отложить на {ring.snooze} мин
          </button>
        ) : null}
      </div>

      {ring.emergency ? (
        <div className="alarm-emergency">
          <button
            className="alarm-emergency-btn"
            onPointerDown={startHold}
            onPointerUp={stopHold}
            onPointerLeave={stopHold}
            onPointerCancel={stopHold}
          >
            <span className="hold-fill" style={{ width: emergencyHold + '%' }} />
            Экстренно выключить (удерживай)
          </button>
        </div>
      ) : null}
    </div>
  )
}
