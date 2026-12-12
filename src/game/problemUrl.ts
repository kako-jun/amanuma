/**
 * 問題リンク (共有 URL) の純粋ロジック (Issue #169)。
 *
 * リンクはクエリパラメータでセッションを **完全に** 決定する:
 *
 * | param      | 値                                             | 既定 (省略時) |
 * |------------|------------------------------------------------|---------------|
 * | problem    | `1` (問題リンクの印。無い場合は通常起動)        | —             |
 * | seed       | シード文字列 (必須)                             | —             |
 * | goal       | `make777` / `clearTargets` / `scoreWithinMoves` | `make777`     |
 * | goalScore  | goal=scoreWithinMoves の目標スコア              | (goal 固有)   |
 * | goalMoves  | goal=scoreWithinMoves の手数上限                | (goal 固有)   |
 * | mode       | `timeAttack` / `scoreAttack`                   | `scoreAttack` |
 * | players    | `single` / `versus`                            | `single`      |
 * | difficulty | `easy` / `normal` / `hard`                     | `easy`        |
 * | garbage    | `on` / `off`                                   | versus: `off` / single: 不問 |
 *
 * 生成側 (buildProblemQuery) は全パラメータを明示的に書き出すため、
 * リンク単体でセッションが一意に決まる。パース側の既定は、適用対象が
 * 無いパラメータ (例: make777 での goalScore) と、手で短く書かれた
 * リンクのための文書化されたフォールバックに限る。
 *
 * リンク開始の起動経路: main.ts の bootstrap が通常の起動プラン
 * (Issue #133) より前に本モジュールで URL を解釈し、問題パラメータが
 * あればタイトル画面を経由せず直接開始する。問題パラメータが無い
 * 通常起動は従来通りタイトル着地で一切変わらない。
 *
 * 盤面を明示する問題は URL に載らない (長くなるため)。その場合は
 * 問題テキスト取り込み (parseProblem) が補完経路になる。
 *
 * 本モジュールは DOM / window に依存しない純粋関数のみ
 * (URLSearchParams は標準ライブラリとして使う)。
 */
import type { GameDifficulty, GameMode } from '../types/GameState'
import type { ProblemDefinition, ProblemGoal } from '../types/Problem'
import { isGarbageEnabled } from './problem'

export const PROBLEM_QUERY_PARAM = 'problem'

/** リンクが決定するセッション設定一式。 */
export interface ProblemSession {
  problem: ProblemDefinition
  mode: GameMode
  versus: boolean
  difficulty: GameDifficulty
  /** お邪魔 ON/OFF (シングルでは不問だが値は保持する)。 */
  garbage: boolean
}

/** セッション設定から問題リンクのクエリ文字列 (`?problem=1&...`) を作る。 */
export function buildProblemQuery(session: ProblemSession): string {
  const { problem } = session
  const params = new URLSearchParams()
  params.set('problem', '1')
  params.set('seed', problem.seed ?? '')
  params.set('goal', problem.goal.type)
  if (problem.goal.type === 'scoreWithinMoves') {
    params.set('goalScore', String(problem.goal.targetScore))
    params.set('goalMoves', String(problem.goal.maxMoves))
  }
  params.set('mode', session.mode)
  params.set('players', session.versus ? 'versus' : 'single')
  params.set('difficulty', session.difficulty)
  params.set('garbage', session.garbage ? 'on' : 'off')
  return `?${params.toString()}`
}

/** セッション設定から共有リンク URL 全体を作る (base はページ URL)。 */
export function buildProblemUrl(
  baseUrl: string,
  session: ProblemSession
): string {
  const q = buildProblemQuery(session)
  try {
    const url = new URL(baseUrl)
    url.search = q
    url.hash = ''
    return url.toString()
  } catch {
    return `${baseUrl}${q}`
  }
}

/** 現在の問題/セッションから共有リンク用セッションを組み立てる。 */
export function sessionFromProblem(problem: ProblemDefinition): ProblemSession {
  const versus = problem.versus ?? false
  return {
    problem,
    mode: problem.mode ?? 'scoreAttack',
    versus,
    difficulty: problem.difficulty ?? 'easy',
    // お邪魔 ON/OFF の決定は problem.ts の isGarbageEnabled を正本とする
    // (Issue #169 レビュー NIT-7: ここで再実装しない)。
    garbage: isGarbageEnabled(problem),
  }
}

/**
 * セッションが共有リンクで完全に表現できるか (Issue #169 レビュー
 * SHOULD-5)。
 *
 * リンクが運べるのはシード (と目標・セッション設定) だけであり、
 * 盤面 (board) や明示配布列 (dealt) を持つ問題はリンク化できない:
 * board のみの問題は seed が空になりパースできない (P169-URL-07)、
 * seed + board/dealt の問題はリンクがそれらを黙って落として別の
 * 問題になってしまう。したがって共有リンクを出してよいのは
 * 「seed があり、board も dealt も無い」純シード問題のセッション
 * だけである。
 */
export function isShareableProblemSession(session: ProblemSession): boolean {
  const { problem } = session
  return (
    problem.seed !== undefined &&
    problem.seed.length > 0 &&
    problem.board === undefined &&
    problem.dealt === undefined
  )
}

function parsePositiveInt(raw: string | null): number | null {
  if (raw === null || !/^\d+$/.test(raw)) return null
  const n = Number(raw)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

/**
 * URL クエリ文字列から問題セッションを解釈する。
 *
 * - 問題パラメータが無い: null (通常起動、Issue #133 の経路へ)。
 * - 問題パラメータがあるが不正: `{ ok: false, error }` (開始しない)。
 * - 正常: `{ ok: true, session }`。
 */
export function parseProblemFromSearch(
  search: string
): { ok: true; session: ProblemSession } | { ok: false; error: string } | null {
  let params: URLSearchParams
  try {
    params = new URLSearchParams(search)
  } catch {
    return null
  }
  if (params.get(PROBLEM_QUERY_PARAM) !== '1') return null

  const seed = params.get('seed')
  if (seed === null || seed.length === 0)
    return { ok: false, error: 'problem link: seed is required' }

  const goalRaw = params.get('goal') ?? 'make777'
  let goal: ProblemGoal
  if (goalRaw === 'make777') goal = { type: 'make777' }
  else if (goalRaw === 'clearTargets') goal = { type: 'clearTargets' }
  else if (goalRaw === 'scoreWithinMoves') {
    const targetScore = parsePositiveInt(params.get('goalScore'))
    const maxMoves = parsePositiveInt(params.get('goalMoves'))
    if (targetScore === null || maxMoves === null)
      return {
        ok: false,
        error:
          'problem link: goalScore and goalMoves must be positive integers',
      }
    goal = { type: 'scoreWithinMoves', targetScore, maxMoves }
  } else {
    return { ok: false, error: `problem link: unknown goal "${goalRaw}"` }
  }

  const modeRaw = params.get('mode') ?? 'scoreAttack'
  if (modeRaw !== 'timeAttack' && modeRaw !== 'scoreAttack')
    return { ok: false, error: `problem link: unknown mode "${modeRaw}"` }
  const mode: GameMode = modeRaw

  const playersRaw = params.get('players') ?? 'single'
  if (playersRaw !== 'single' && playersRaw !== 'versus')
    return { ok: false, error: `problem link: unknown players "${playersRaw}"` }
  const versus = playersRaw === 'versus'

  const difficultyRaw = params.get('difficulty') ?? 'easy'
  if (
    difficultyRaw !== 'easy' &&
    difficultyRaw !== 'normal' &&
    difficultyRaw !== 'hard'
  )
    return {
      ok: false,
      error: `problem link: unknown difficulty "${difficultyRaw}"`,
    }
  const difficulty: GameDifficulty = difficultyRaw

  const garbageRaw = params.get('garbage')
  let garbage: boolean
  if (garbageRaw === null)
    garbage = false // 対戦問題の既定は OFF (並行解決)
  else if (garbageRaw === 'on') garbage = true
  else if (garbageRaw === 'off') garbage = false
  else
    return { ok: false, error: `problem link: unknown garbage "${garbageRaw}"` }

  const problem: ProblemDefinition = {
    version: 1,
    id: `link-${seed}`,
    cols: 5,
    rows: 10,
    seed,
    goal,
    mode,
    versus,
    difficulty,
    garbage,
  }
  return { ok: true, session: { problem, mode, versus, difficulty, garbage } }
}
