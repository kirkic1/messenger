import { useEffect, useMemo, useState } from 'react'
import Icon from './Icons'

const TTT_LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]]

export function tttWinner(board) {
  for (const L of TTT_LINES) {
    if (board[L[0]] && board[L[0]] === board[L[1]] && board[L[0]] === board[L[2]]) return { line: L, mark: board[L[0]] }
  }
  return board.every(Boolean) ? { line: null, mark: 'draw' } : null
}

export function TicTacToe({ game, onMove, onClose }) {
  const board = Array.isArray(game.board) && game.board.length === 9 ? game.board : Array(9).fill('')
  const myColor = game.color
  const myTurn = game.status === 'active' && game.turn === myColor
  const w = tttWinner(board)
  const statusText = game.status === 'finished'
    ? (game.result === 'draw' ? 'Ничья' : game.result === myColor ? 'Вы победили!' : 'Вы проиграли')
    : game.status === 'pending' ? 'Ожидаем ответа соперника'
      : game.status === 'invited' ? 'Приглашение'
        : myTurn ? 'Ваш ход' : 'Ход соперника'
  return (
    <div className="chess-screen">
      <header className="top">
        <button className="icon" onClick={onClose}><Icon name="back" size={22} /></button>
        <div className="chess-title"><b>{game.peerName || 'Соперник'}</b><span className="muted small">{statusText}</span></div>
        <div className={'ttt-sym ' + myColor}>{myColor === 'x' ? '✕' : '○'}</div>
      </header>
      <div className="ttt-wrap">
        <div className="ttt-board">
          {board.map((v, i) => (
            <button
              key={i}
              className={'ttt-cell' + (v ? ' ' + v : '') + (w && w.line && w.line.includes(i) ? ' win' : '')}
              onClick={() => { if (myTurn && !v && game.status === 'active') onMove(i) }}
            >{v === 'x' ? '✕' : v === 'o' ? '○' : ''}</button>
          ))}
        </div>
      </div>
      <div className="chess-controls">
        {game.status === 'finished'
          ? <button className="btn ghost" onClick={onClose}>Закрыть</button>
          : <button className="btn ghost danger" onClick={onClose}>Выйти</button>}
      </div>
    </div>
  )
}

export function Words({ game, me, onSend, onEnd, onClose }) {
  const [input, setInput] = useState('')
  const chain = Array.isArray(game.chain) ? game.chain : []
  const myTurn = game.status === 'active' && game.turn === me
  const last = chain.length ? String(chain[chain.length - 1].w || '') : ''
  const need = last ? last.slice(-1).toUpperCase() : ''
  const statusText = game.status === 'finished' ? 'Игра завершена'
    : game.status === 'pending' ? 'Ожидаем ответа соперника'
      : game.status === 'invited' ? 'Приглашение'
        : myTurn ? 'Ваш ход' : 'Ход соперника'
  return (
    <div className="chess-screen">
      <header className="top">
        <button className="icon" onClick={onClose}><Icon name="back" size={22} /></button>
        <div className="chess-title"><b>{game.peerName || 'Соперник'}</b><span className="muted small">{statusText}{need ? ' · слово на «' + need + '»' : ''}</span></div>
        <div className="words-count">{chain.length}</div>
      </header>
      <div className="words-wrap">
        {chain.length === 0
          ? <p className="muted small center" style={{ marginTop: 20 }}>Напишите первое слово — соперник должен продолжить на его последнюю букву.</p>
          : (
            <div className="words-chain">
              {chain.map((c, i) => (
                <span key={i} className={'word-chip' + (c.by === me ? ' mine' : '')}>{c.w}</span>
              ))}
            </div>
          )}
      </div>
      <form className="words-input" onSubmit={(e) => { e.preventDefault(); const w = input.trim(); if (!w) return; onSend(w); setInput('') }}>
        <input
          className="field"
          placeholder={myTurn ? (need ? 'Слово на «' + need + '»' : 'Ваше слово') : 'Ждём соперника…'}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={!myTurn}
          autoCapitalize="off"
          autoCorrect="off"
        />
        <button className="send" type="submit" disabled={!myTurn || !input.trim()}><Icon name="send" size={20} /></button>
      </form>
      <div className="chess-controls">
        {game.status === 'finished'
          ? <button className="btn ghost" onClick={onClose}>Закрыть</button>
          : <button className="btn ghost danger" onClick={onEnd}>Завершить игру</button>}
      </div>
    </div>
  )
}

// ---------- Sudoku (single player) ----------
const shuffle = (a) => { const r = a.slice(); for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]] } return r }

function sudokuOk(g, r, c, v) {
  for (let i = 0; i < 9; i++) if (g[r][i] === v || g[i][c] === v) return false
  const br = Math.floor(r / 3) * 3
  const bc = Math.floor(c / 3) * 3
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (g[br + i][bc + j] === v) return false
  return true
}

function sudokuFill(g) {
  for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
    if (g[r][c] === 0) {
      for (const v of shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9])) {
        if (sudokuOk(g, r, c, v)) { g[r][c] = v; if (sudokuFill(g)) return true; g[r][c] = 0 }
      }
      return false
    }
  }
  return true
}

function sudokuCount(g, limit) {
  for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
    if (g[r][c] === 0) {
      let n = 0
      for (let v = 1; v <= 9; v++) {
        if (sudokuOk(g, r, c, v)) { g[r][c] = v; n += sudokuCount(g, limit - n); g[r][c] = 0; if (n >= limit) return n }
      }
      return n
    }
  }
  return 1
}

function genSudoku(holes) {
  const g = Array.from({ length: 9 }, () => Array(9).fill(0))
  sudokuFill(g)
  const solution = g.map((r) => r.slice())
  const cells = shuffle([...Array(81).keys()])
  let removed = 0
  for (const idx of cells) {
    if (removed >= holes) break
    const r = Math.floor(idx / 9), c = idx % 9
    const bak = g[r][c]
    g[r][c] = 0
    if (sudokuCount(g, 2) !== 1) g[r][c] = bak
    else removed++
  }
  return { puzzle: g.map((r) => r.slice()), solution }
}

export function Sudoku({ onClose }) {
  const [puzzle, setPuzzle] = useState(null)
  const [grid, setGrid] = useState(null)
  const [sel, setSel] = useState(null)
  const [diff, setDiff] = useState('normal')
  const holes = diff === 'easy' ? 38 : diff === 'hard' ? 52 : 45

  const start = (d) => {
    const h = d === 'easy' ? 38 : d === 'hard' ? 52 : 45
    const { puzzle: p, solution } = genSudoku(h)
    setPuzzle(p); setGrid(p.map((r) => r.slice())); setSel(null); setSolution(solution)
  }
  const [solution, setSolution] = useState(null)
  useEffect(() => { start('normal') }, [])

  const setCell = (v) => {
    if (sel == null || !grid) return
    const [r, c] = sel
    if (puzzle[r][c]) return
    const g = grid.map((row) => row.slice())
    g[r][c] = v
    setGrid(g)
  }

  const conflicts = useMemo(() => {
    const bad = new Set()
    if (!grid) return bad
    for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
      const v = grid[r][c]
      if (!v) continue
      for (let i = 0; i < 9; i++) {
        if (i !== c && grid[r][i] === v) { bad.add(r + ',' + c); bad.add(r + ',' + i) }
        if (i !== r && grid[i][c] === v) { bad.add(r + ',' + c); bad.add(i + ',' + c) }
      }
      const br = Math.floor(r / 3) * 3, bc = Math.floor(c / 3) * 3
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
        const rr = br + i, cc = bc + j
        if ((rr !== r || cc !== c) && grid[rr][cc] === v) { bad.add(r + ',' + c); bad.add(rr + ',' + cc) }
      }
    }
    return bad
  }, [grid])

  const filled = !!grid && grid.every((row) => row.every((v) => v > 0))
  // A full board is not a solved board: check it against the generated
  // solution, otherwise the header used to claim "Решено!" for any digits.
  const wrong = filled && !!solution && grid.some((row, r) => row.some((v, c) => v !== solution[r][c]))
  const done = filled && !wrong

  return (
    <div className="chess-screen">
      <header className="top">
        <button className="icon" onClick={onClose}><Icon name="back" size={22} /></button>
        <div className="chess-title"><b>Судоку</b><span className="muted small">{done ? 'Решено!' : wrong ? 'Есть ошибки' : 'Заполните поле'}</span></div>
        <div className="words-count">{diff === 'easy' ? 'лёгкое' : diff === 'hard' ? 'сложное' : 'среднее'}</div>
      </header>
      <div className="sdk-wrap">
        <div className="sdk-board">
          {grid && grid.map((row, r) => row.map((v, c) => {
            const fixed = puzzle[r][c] > 0
            const isSel = sel && sel[0] === r && sel[1] === c
            const bad = conflicts.has(r + ',' + c)
            const cls = ['sdk-cell', fixed ? 'fixed' : '', isSel ? 'sel' : '', bad ? 'bad' : '',
              (c === 2 || c === 5) ? 'br' : '', (r === 2 || r === 5) ? 'bb' : ''].filter(Boolean).join(' ')
            return <button key={r + '-' + c} className={cls} onClick={() => setSel([r, c])}>{v || ''}</button>
          }))}
        </div>
        <div className="sdk-pad">
          {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <button key={n} onClick={() => setCell(n)}>{n}</button>)}
          <button className="sdk-erase" onClick={() => setCell(0)}><Icon name="close" size={16} /></button>
        </div>
      </div>
      <div className="chess-controls">
        <button className={'btn ghost' + (diff === 'easy' ? ' on' : '')} onClick={() => { setDiff('easy'); start('easy') }}>Лёгкое</button>
        <button className={'btn ghost' + (diff === 'normal' ? ' on' : '')} onClick={() => { setDiff('normal'); start('normal') }}>Среднее</button>
        <button className={'btn ghost' + (diff === 'hard' ? ' on' : '')} onClick={() => { setDiff('hard'); start('hard') }}>Сложное</button>
      </div>
    </div>
  )
}
