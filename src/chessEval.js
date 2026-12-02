// Lightweight built-in chess evaluation for the white/black advantage bar.
// It is a small alpha-beta search over material + simple positional bonuses.
// It is intentionally dependency-free so it always works offline (no external
// WASM/Stockfish download that could fail on some devices or networks).

const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 }

const centerBonus = (f, r) => {
  const cf = Math.min(f, 7 - f)
  const cr = Math.min(r, 7 - r)
  return (3 - Math.min(cf, cr)) * 6
}

export function evaluateWhite(chess) {
  const board = chess.board()
  let s = 0
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const sq = board[r][f]
      if (!sq) continue
      let v = VAL[sq.type] || 0
      if (sq.type === 'p') v += (sq.color === 'w' ? (6 - r) : (r - 1)) * 6
      if (sq.type === 'n' || sq.type === 'b') v += centerBonus(f, r)
      s += sq.color === 'w' ? v : -v
    }
  }
  return s
}

const MATE = 100000

function quiesce(chess, alpha, beta, qd) {
  const stand = (chess.turn() === 'w' ? 1 : -1) * evaluateWhite(chess)
  if (qd <= 0) return stand
  if (stand >= beta) return beta
  if (stand > alpha) alpha = stand
  const caps = chess.moves({ verbose: true }).filter((m) => m.captured)
  caps.sort((a, b) => (VAL[b.captured] || 0) - (VAL[a.captured] || 0))
  for (const m of caps) {
    chess.move(m)
    const s = -quiesce(chess, -beta, -alpha, qd - 1)
    chess.undo()
    if (s >= beta) return beta
    if (s > alpha) alpha = s
  }
  return alpha
}

function negamax(chess, depth, alpha, beta) {
  if (chess.isGameOver()) {
    if (chess.isCheckmate()) return -MATE - depth
    return 0
  }
  if (depth === 0) return quiesce(chess, alpha, beta, 2)
  const moves = chess.moves({ verbose: true })
  moves.sort((a, b) => (b.captured ? 1 : 0) - (a.captured ? 1 : 0))
  let best = -Infinity
  for (const m of moves) {
    chess.move(m)
    const s = -negamax(chess, depth - 1, -beta, -alpha)
    chess.undo()
    if (s > best) best = s
    if (best > alpha) alpha = best
    if (alpha >= beta) break
  }
  return best
}

// Returns centipawns from White's point of view. Positive = White is better.
export function analyze(chess, depth = 2) {
  if (chess.isGameOver()) {
    if (chess.isCheckmate()) return chess.turn() === 'w' ? -MATE : MATE
    return 0
  }
  const turn = chess.turn()
  const score = negamax(chess, depth, -Infinity, Infinity)
  return (turn === 'w' ? 1 : -1) * score
}

// Maps centipawns to a 0..1 share of the bar that belongs to White.
export function whiteShare(cp) {
  const clamped = Math.max(-1200, Math.min(1200, cp))
  return 1 / (1 + Math.pow(10, -clamped / 400))
}
