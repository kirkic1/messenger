import { useEffect, useMemo, useRef, useState } from 'react'
import { Chess } from 'chess.js'
import Icon from './Icons'

const FILES = 'abcdefgh'

// Pieces are drawn as SVG so the colour is always correct, even on old Android
// WebViews where the Unicode chess glyphs render as a fixed-colour font.
const CH_BASE = <path d="M13.5 34h18v3.4c0 1.2-1 2-2.2 2H15.7c-1.2 0-2.2-.8-2.2-2z" />
const CH_SHAPES = {
  p: <><circle cx="22.5" cy="12.5" r="5.6" /><path d="M17.6 33.8c0-5.6 2.3-8.6 2.3-13.3h5.2c0 4.7 2.3 7.7 2.3 13.3z" />{CH_BASE}</>,
  r: <><path d="M12.6 11.6h4.6v3.1h3.5v-3.1h3.6v3.1h3.5v-3.1h4.6v7.6l-2.6 2.9v10.1H15.2V21.3l-2.6-2.9z" />{CH_BASE}</>,
  n: <><path d="M20 10.4c-4.2 0-7.4 2.7-9.3 7-1.5 3.3-1.7 6.9-.6 9.9 1.1-2.3 3.2-3.9 5.8-4.3l1.4 5.4h13c0-9.5-4.6-18-10.3-18z" />{CH_BASE}</>,
  b: <><path d="M22.5 7.6a3.1 3.1 0 00-1.6 5.8C16.8 15.8 15 19.7 15 24h15c0-4.3-1.8-8.2-5.9-10.6a3.1 3.1 0 00-1.6-5.8z" /><path d="M22.5 5v3.4M20.9 6.7h3.2" fill="none" /><rect x="15" y="23.8" width="15" height="3" rx="1.3" />{CH_BASE}</>,
  q: <><path d="M11 13.8l3.5 12.6h16L34 13.8l-5.3 5.3L25.3 10.4 22.5 19.9 19.7 10.4l-3.4 8.7z" /><circle cx="11" cy="12.3" r="1.7" /><circle cx="19.7" cy="8.4" r="1.7" /><circle cx="25.3" cy="8.4" r="1.7" /><circle cx="34" cy="12.3" r="1.7" /><rect x="14.4" y="26.4" width="16.2" height="2.9" rx="1.3" />{CH_BASE}</>,
  k: <><path d="M22.5 5.4v6M19.5 8.4h6" fill="none" /><path d="M22.5 13.6c-4.6 0-8.2 3.4-8.2 7.9 0 4.6 3 8.4 8.2 13.5 5.2-5.1 8.2-8.9 8.2-13.5 0-4.5-3.6-7.9-8.2-7.9z" /><rect x="14.4" y="30" width="16.2" height="2.9" rx="1.3" />{CH_BASE}</>
}

function Piece({ type, color }) {
  const light = color === 'w'
  return (
    <svg className="chess-pc" viewBox="0 0 45 45" aria-hidden="true">
      <g fill={light ? '#fdfdfd' : '#262421'} stroke={light ? '#2b2b2b' : '#d9d9d9'} strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round">
        {CH_SHAPES[type]}
        {type === 'n' ? <circle cx="18.6" cy="15.2" r="1.1" fill={light ? '#2b2b2b' : '#e8e8e8'} stroke="none" /> : null}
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
