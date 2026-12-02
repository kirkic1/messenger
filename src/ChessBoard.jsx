import { useMemo, useState } from 'react'
import { Chess } from 'chess.js'
import Icon from './Icons'

const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' }
const FILES = 'abcdefgh'

function buildChess(game) {
  const c = new Chess()
  try {
    if (Array.isArray(game.moves) && game.moves.length) {
      for (const m of game.moves) {
        c.move({ from: m.from, to: m.to, ...(m.promotion ? { promotion: m.promotion } : {}) })
      }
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

  const statusText = game.status === 'finished'
    ? (game.result === '1-0' ? 'Победа белых' : game.result === '0-1' ? 'Победа чёрных' : game.result === 'declined' ? 'Приглашение отклонено' : 'Ничья')
    : game.status === 'pending' ? 'Ожидаем ответа соперника'
      : game.status === 'invited' ? 'Приглашение'
        : chess.isCheckmate() ? 'Мат'
          : chess.isDraw() ? 'Ничья'
            : myTurn ? 'Ваш ход' : 'Ход соперника'

  const cp = game.evalCp
  const share = game.evalShare != null ? game.evalShare : 0.5

  return (
    <div className="chess-screen">
      <header className="top">
        <button className="icon" onClick={onClose}><Icon name="back" size={22} /></button>
        <div className="chess-title">
          <b>{game.peerName || 'Соперник'}</b>
          <span className="muted small">{statusText}{chess.isCheck() && !chess.isGameOver() ? ' · шах' : ''}</span>
        </div>
        <div className={`chess-color ${myColor === 'w' ? 'w' : 'b'}`} title="Ваш цвет" />
      </header>

      <div className="chess-body">
        <div className="chess-eval-col">
          <div className={'chess-eval-num' + (cp != null && cp < 0 ? ' black-adv' : '')}>{evalLabel(cp)}</div>
          <div className="chess-eval">
            <div className="chess-eval-white" style={{ height: Math.round(share * 100) + '%' }} />
            {game.evalBusy ? <span className="chess-eval-busy">…</span> : null}
          </div>
        </div>

        <div className="chess-board">
          {rows.map((r) => cols.map((f) => {
            const sq = FILES[f] + (8 - r)
            const piece = board[r][f]
            const isLight = (r + f) % 2 === 0
            const isTarget = targets.some((m) => m.to === sq)
            const cls = ['chess-sq', isLight ? 'light' : 'dark']
            if (sel === sq) cls.push('sel')
            if (last && (last.from === sq || last.to === sq)) cls.push('last')
            if (checkSq === sq) cls.push('check')
            return (
              <div key={sq} className={cls.join(' ')} onClick={() => tap(sq, piece)}>
                {8 - r === bottomRank ? <span className="chess-coord file">{FILES[f]}</span> : null}
                {FILES[f] === leftFile ? <span className="chess-coord rank">{8 - r}</span> : null}
                {piece ? <span className={'chess-piece ' + piece.color}>{GLYPH[piece.type]}</span> : null}
                {isTarget ? <span className={'chess-dot' + (piece ? ' cap' : '')} /> : null}
              </div>
            )
          }))}
        </div>
      </div>

      {promo && (
        <div className="chess-promo">
          {['q', 'r', 'b', 'n'].map((p) => (
            <button key={p} onClick={() => pickPromo(p)}><span className={'chess-piece ' + myColor}>{GLYPH[p]}</span></button>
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
