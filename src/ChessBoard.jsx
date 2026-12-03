import { useEffect, useMemo, useRef, useState } from 'react'
import { Chess } from 'chess.js'
import Icon from './Icons'

const FILES = 'abcdefgh'

// Classic Cburnett chess pieces as inline SVG. They look the same as the usual
// chess sets but the colour is painted explicitly, so it is correct on any
// WebView (old Android fonts used to ignore the text colour).
const CH_SHAPES = {
  p: <path d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z" />,
  r: <g>
    <path d="M9 39h27v-3H9v3zM12.5 32l1.5-2.5h17l1.5 2.5h-20zM12 36v-4h21v4H12z" />
    <path d="M14 29.5v-13h17v13H14z" />
    <path d="M14 16.5L11 14h23l-3 2.5H14zM11 14V9h4v2h5V9h5v2h5V9h4v5H11z" />
    <path d="M12 35.5h21M13 31.5h19M14 29.5h17M14 16.5h17M11 14h23" fill="none" strokeWidth="1" />
  </g>,
  n: <g>
    <path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21" />
    <path d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.04-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.99-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.99 2.5-3c1 0 1 3 1 3" />
    <circle cx="9.5" cy="25.5" r=".5" className="ch-eye" />
  </g>,
  b: <g>
    <path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.35.49-2.32.47-3-.5 1.35-1.94 3-2 3-2z" />
    <path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z" />
    <path d="M25 8a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0z" />
    <path d="M17.5 26h10M15 30h15m-7.5-14.5v5M20 18h5" fill="none" strokeWidth="1" strokeLinejoin="miter" />
  </g>,
  q: <g>
    <circle cx="6" cy="12" r="2.75" /><circle cx="14" cy="9" r="2.75" /><circle cx="22.5" cy="8" r="2.75" /><circle cx="31" cy="9" r="2.75" /><circle cx="39" cy="12" r="2.75" />
    <path d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z" strokeLinecap="butt" />
    <path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z" strokeLinecap="butt" />
    <path d="M11.5 30c3.5-1 18.5-1 22 0M12 33.5c6-1 15-1 21 0" fill="none" />
  </g>,
  k: <g>
    <path d="M22.5 11.63V6M20 8h5" fill="none" strokeLinejoin="miter" />
    <path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5" strokeLinecap="butt" strokeLinejoin="miter" />
    <path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z" />
    <path d="M11.5 30c5.5-3 15.5-3 21 0m-21 3.5c5.5-3 15.5-3 21 0m-21 3.5c5.5-3 15.5-3 21 0" fill="none" />
  </g>
}

function Piece({ type, color }) {
  // Vector pieces: the colour is painted explicitly, so it is correct on every
  // device (MIUI and other ROMs render the Unicode chess glyphs with a fixed
  // colour font, which made both sides look the same).
  const light = color === 'w'
  return (
    <svg className="chess-pc" viewBox="0 0 45 45" aria-hidden="true">
      <g
        fill={light ? '#ffffff' : '#262421'}
        stroke={light ? '#000000' : '#e9e9e9'}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {CH_SHAPES[type]}
        {type === 'n' ? <circle cx="9.5" cy="25.5" r=".5" fill={light ? '#000' : '#e9e9e9'} stroke={light ? '#000' : '#e9e9e9'} /> : null}
      </g>
    </svg>
  )
}
const INIT = { p: 8, n: 2, b: 2, r: 2, q: 1 }
const PVAL = { p: 1, n: 3, b: 3, r: 5, q: 9 }

function buildChess(game) {
  const c = new Chess()
  try {
    if (Array.isArray(game.moves) && game.moves.length) {
      for (const m of game.moves) c.move({ from: m.from, to: m.to, ...(m.promotion ? { promotion: m.promotion } : {}) })
    } else if (game.fen) {
      c.load(game.fen)
    }
  } catch {}
  return c
}

function evalLabel(cp) {
  if (cp == null) return '0.0'
  if (Math.abs(cp) > 90000) return cp > 0 ? '+M' : '−M'
  const v = cp / 100
  return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1)
}

export default function ChessBoard({ game, onMove, onResign, onDraw, onClose }) {
  const chess = useMemo(() => buildChess(game), [game.moves, game.fen, game.status])
  const [sel, setSel] = useState(null)
  const [promo, setPromo] = useState(null)
  const [anim, setAnim] = useState(null)

  const myColor = game.color
  const active = game.status === 'active'
  const myTurn = active && chess.turn() === myColor
  const board = chess.board()
  const last = game.moves && game.moves.length ? game.moves[game.moves.length - 1] : null
  const checkSq = chess.isCheck() ? findKing(board, chess.turn()) : null

  const targets = useMemo(() => {
    if (!sel) return []
    try { return chess.moves({ square: sel, verbose: true }) } catch { return [] }
  }, [sel, chess, game.moves.length])

  function findKing(b, color) {
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
      const p = b[r][f]
      if (p && p.type === 'k' && p.color === color) return FILES[f] + (8 - r)
    }
    return null
  }

  // Slide animation for the latest move (castling also slides the rook).
  const prevLen = useRef((game.moves || []).length)
  useEffect(() => {
    const len = (game.moves || []).length
    if (len === prevLen.current + 1) {
      const m = game.moves[len - 1]
      const mover = chess.turn() === 'w' ? 'b' : 'w'
      const f = FILES.indexOf(m.to[0])
      const r = 8 - parseInt(m.to[1])
      const type = (board[r] && board[r][f] && board[r][f].type) || 'p'
      const segs = [{ from: m.from, to: m.to, color: mover, type }]
      if (m.san === 'O-O' || m.san === 'O-O-O') {
        const rank = mover === 'w' ? '1' : '8'
        if (m.san === 'O-O') segs.push({ from: 'h' + rank, to: 'f' + rank, color: mover, type: 'r' })
        else segs.push({ from: 'a' + rank, to: 'd' + rank, color: mover, type: 'r' })
      }
      setAnim(segs.map((s, i) => ({ ...s, id: len + '-' + s.to + '-' + i })))
      const t = setTimeout(() => setAnim(null), 250)
      prevLen.current = len
      return () => clearTimeout(t)
    }
    prevLen.current = len
  }, [game.moves?.length])

  function posOf(sq) {
    const f = FILES.indexOf(sq[0])
    const r = 8 - parseInt(sq[1])
    return { rp: myColor === 'w' ? r : 7 - r, fp: myColor === 'w' ? f : 7 - f }
  }

  function tap(sq, piece) {
    if (!active) return
    if (sel && targets.some((m) => m.to === sq)) {
      const opts = targets.filter((m) => m.to === sq)
      if (opts.some((m) => m.promotion)) { setPromo({ from: sel, to: sq }); return }
      onMove({ from: sel, to: sq })
      setSel(null)
      return
    }
    if (piece && piece.color === myColor && myTurn) { setSel(sq); return }
    setSel(null)
  }

  function pickPromo(p) {
    if (promo) onMove({ from: promo.from, to: promo.to, promotion: p })
    setPromo(null)
    setSel(null)
  }

  const rows = myColor === 'b' ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7]
  const cols = myColor === 'b' ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7]
  const bottomRank = myColor === 'b' ? 8 : 1
  const leftFile = myColor === 'b' ? 'h' : 'a'

  // Material: remaining value per side, captured pieces and the advantage.
  const mat = useMemo(() => {
    const cnt = { w: {}, b: {} }
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
      const p = board[r][f]
      if (p) cnt[p.color][p.type] = (cnt[p.color][p.type] || 0) + 1
    }
    const val = (c) => (c.p || 0) + (c.n || 0) * 3 + (c.b || 0) * 3 + (c.r || 0) * 5 + (c.q || 0) * 9
    const lost = (color) => {
      const out = []
      for (const t of ['q', 'r', 'b', 'n', 'p']) {
        const n = Math.max(0, INIT[t] - (cnt[color][t] || 0))
        for (let i = 0; i < n; i++) out.push(t)
      }
      return out
    }
    return { diff: val(cnt.w) - val(cnt.b), whiteLost: lost('w'), blackLost: lost('b') }
  }, [board])

  const oppColor = myColor === 'w' ? 'b' : 'w'
  const myCaptured = myColor === 'w' ? mat.blackLost : mat.whiteLost
  const oppCaptured = myColor === 'w' ? mat.whiteLost : mat.blackLost
  const myAdv = myColor === 'w' ? mat.diff : -mat.diff
  const oppAdv = -myAdv

  const reasonLabel = (r) => r === 'stalemate' ? 'пат' : r === 'repetition' ? 'повторение' : r === 'fifty' ? '50 ходов' : r === 'material' ? 'недостаточно фигур' : r === 'agreement' ? 'по согласию' : r === 'resign' ? 'сдача' : r === 'mate' ? 'мат' : ''
  const statusText = game.status === 'finished'
    ? (game.result === '1-0' ? 'Победа белых' : game.result === '0-1' ? 'Победа чёрных' : game.result === 'declined' ? 'Приглашение отклонено' : 'Ничья' + (reasonLabel(game.reason) ? ' · ' + reasonLabel(game.reason) : ''))
    : game.status === 'pending' ? 'Ожидаем ответа соперника'
      : game.status === 'invited' ? 'Приглашение'
        : chess.isCheckmate() ? 'Мат'
          : chess.isDraw() ? 'Ничья'
            : myTurn ? 'Ваш ход' : 'Ход соперника'

  const cp = game.evalCp
  const share = game.evalShare != null ? game.evalShare : 0.5
  const iWon = game.status === 'finished' && ((myColor === 'w' && game.result === '1-0') || (myColor === 'b' && game.result === '0-1'))
  const iLost = game.status === 'finished' && ((myColor === 'w' && game.result === '0-1') || (myColor === 'b' && game.result === '1-0'))
  const drawn = game.status === 'finished' && !iWon && !iLost

  const ghosts = (anim || []).map((s) => ({ s, from: posOf(s.from), to: posOf(s.to) }))

  return (
    <div className="chess-screen">
      <header className="top">
        <button className="icon" onClick={onClose}><Icon name="back" size={22} /></button>
        <div className="chess-title">
          <b>{game.peerName || 'Соперник'} <span className="chess-rating">{game.oppRating || 1200}</span></b>
          <span className="muted small">{statusText}{chess.isCheck() && !chess.isGameOver() ? ' · шах' : ''}</span>
        </div>
        <div className={`chess-color ${myColor === 'w' ? 'w' : 'b'}`} title="Ваш цвет" />
      </header>

      <div className="chess-player">
        <span className="chess-player-name">{game.peerName || 'Соперник'} <span className="chess-rating">{game.oppRating || 1200}</span></span>
        <span className="chess-captured">
          {oppCaptured.map((t, i) => <span key={i} className="chess-piece mini"><Piece type={t} color={myColor} /></span>)}
        </span>
        {oppAdv > 0 ? <span className="chess-adv">+{oppAdv}</span> : null}
      </div>

      <div className="chess-body">
        <div className="chess-eval-col">
          <div className={'chess-eval-num' + (cp != null && cp < 0 ? ' black-adv' : '')}>{evalLabel(cp)}</div>
          <div className="chess-eval">
            <div className="chess-eval-white" style={{ height: Math.round(share * 100) + '%' }} />
            {game.evalBusy ? <span className="chess-eval-busy">…</span> : null}
          </div>
        </div>

        <div className={'chess-board' + (chess.isCheckmate() ? ' mated' : '')}>
          {rows.map((r) => cols.map((f) => {
            const sq = FILES[f] + (8 - r)
            const piece = board[r][f]
            const isLight = (r + f) % 2 === 0
            const isTarget = targets.some((m) => m.to === sq)
            const hideForAnim = anim && anim.some((s) => s.to === sq)
            const cls = ['chess-sq', isLight ? 'light' : 'dark']
            if (sel === sq) cls.push('sel')
            if (last && (last.from === sq || last.to === sq)) cls.push('last')
            if (checkSq === sq) cls.push('check')
            return (
              <div key={sq} className={cls.join(' ')} onClick={() => tap(sq, piece)}>
                {8 - r === bottomRank ? <span className="chess-coord file">{FILES[f]}</span> : null}
                {FILES[f] === leftFile ? <span className="chess-coord rank">{8 - r}</span> : null}
                {piece && !hideForAnim ? <span className={'chess-piece ' + piece.color}><Piece type={piece.type} color={piece.color} /></span> : null}
                {isTarget ? <span className={'chess-dot' + (piece ? ' cap' : '')} /> : null}
              </div>
            )
          }))}
          {ghosts.map(({ s, from, to }) => (
            <span
              key={s.id}
              className="chess-ghost"
              style={{
                left: from.fp * 12.5 + '%',
                top: from.rp * 12.5 + '%',
                '--dx': (to.fp - from.fp) * 100 + '%',
                '--dy': (to.rp - from.rp) * 100 + '%'
              }}
            >
              <span className={'chess-piece ' + s.color}><Piece type={s.type} color={s.color} /></span>
            </span>
          ))}
          {chess.isCheckmate() && <div className="chess-mate-badge">Мат</div>}
        </div>
      </div>

      <div className="chess-player">
        <span className="chess-player-name">{game.myName || 'Вы'} <span className="chess-rating">{game.myRating || 1200}</span></span>
        <span className="chess-captured">
          {myCaptured.map((t, i) => <span key={i} className="chess-piece mini"><Piece type={t} color={oppColor} /></span>)}
        </span>
        {myAdv > 0 ? <span className="chess-adv">+{myAdv}</span> : null}
      </div>

      {game.status === 'finished' && (
        <div className={'chess-result ' + (iWon ? 'win' : iLost ? 'loss' : 'draw')}>
          {iWon ? 'Победа!' : iLost ? 'Поражение' : 'Ничья'} · {game.result === '1-0' ? '1–0' : game.result === '0-1' ? '0–1' : game.result === 'declined' ? '—' : '½–½'}
          {game.reason && game.reason !== 'declined' && reasonLabel(game.reason) && game.reason !== 'mate' ? ' · ' + reasonLabel(game.reason) : ''}
          {game.ratingDelta ? ' · рейтинг ' + (game.ratingDelta > 0 ? '+' : '') + game.ratingDelta : ''}
        </div>
      )}

      {promo && (
        <div className="chess-promo">
          {['q', 'r', 'b', 'n'].map((p) => (
            <button key={p} onClick={() => pickPromo(p)}><span className="chess-piece"><Piece type={p} color={myColor} /></span></button>
          ))}
        </div>
      )}

      <div className="chess-controls">
        {game.status === 'finished' ? (
          <button className="btn ghost" onClick={onClose}>Закрыть</button>
        ) : (
          <>
            {game.drawOffer ? (
              <>
                <button className="btn" onClick={() => onDraw('accept')}>Принять ничью</button>
                <button className="btn ghost" onClick={() => onDraw('decline')}>Отклонить</button>
              </>
            ) : (
              <button className="btn ghost" disabled={!active} onClick={() => onDraw('offer')}>Предложить ничью</button>
            )}
            <button className="btn ghost danger" disabled={!active} onClick={onResign}>Сдаться</button>
          </>
        )}
      </div>
    </div>
  )
}
