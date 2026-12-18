/**
 * 問題リンク (共有 URL) の純粋ロジックのユニットテスト (Issue #169)。
 *
 * 対象: `src/game/problemUrl.ts`。リンクはクエリパラメータでセッションを
 * 完全に決定する: 生成側は全パラメータを明示し、パース側の既定は
 * 手書きの短いリンクのためのフォールバックに限る。
 */
import { describe, expect, it } from 'vitest'
import {
  PROBLEM_QUERY_PARAM,
  buildProblemQuery,
  buildProblemUrl,
  isShareableProblemSession,
  parseProblemFromSearch,
  sessionFromProblem,
  type ProblemSession,
} from './problemUrl'
import type { ProblemDefinition } from '../types/Problem'

describe('problemUrl (Issue #169)', () => {
  it('P169-URL-01: 全パラメータ指定のリンクはセッションと問題の全フィールドを決める', () => {
    const result = parseProblemFromSearch(
      '?problem=1&seed=S&goal=scoreWithinMoves&goalScore=500&goalMoves=9' +
        '&mode=timeAttack&players=battle&difficulty=hard&garbage=on'
    )
    expect(result).not.toBeNull()
    if (result === null || !result.ok) {
      throw new Error('expected an ok session')
    }
    const { session } = result
    expect(session.mode).toBe('timeAttack')
    expect(session.battle).toBe(true)
    expect(session.difficulty).toBe('hard')
    expect(session.garbage).toBe(true)
    expect(session.problem.seed).toBe('S')
    expect(session.problem.goal).toEqual({
      type: 'scoreWithinMoves',
      targetScore: 500,
      maxMoves: 9,
    })
    expect(session.problem.mode).toBe('timeAttack')
    expect(session.problem.battle).toBe(true)
    expect(session.problem.difficulty).toBe('hard')
    expect(session.problem.garbage).toBe(true)
  })

  it('P169-URL-02: build→parse の往復が全ゴール種でセッションを保存する', () => {
    const problems: ProblemDefinition[] = [
      {
        version: 1,
        id: 'link-a',
        cols: 5,
        rows: 10,
        seed: 'a',
        goal: { type: 'make777' },
        mode: 'scoreAttack',
        battle: false,
        difficulty: 'easy',
        garbage: false,
      },
      {
        version: 1,
        id: 'link-b',
        cols: 5,
        rows: 10,
        seed: 'b',
        goal: { type: 'clearTargets' },
        mode: 'timeAttack',
        battle: true,
        difficulty: 'normal',
        garbage: true,
      },
      {
        version: 1,
        id: 'link-c',
        cols: 5,
        rows: 10,
        seed: 'c',
        goal: { type: 'scoreWithinMoves', targetScore: 500, maxMoves: 9 },
        mode: 'scoreAttack',
        battle: false,
        difficulty: 'hard',
        garbage: false,
      },
    ]
    for (const problem of problems) {
      const session = sessionFromProblem(problem)
      const parsed = parseProblemFromSearch(buildProblemQuery(session))
      expect(parsed).not.toBeNull()
      if (parsed === null || !parsed.ok) {
        throw new Error('expected an ok session')
      }
      // パース側は id を `link-<seed>` で再構成する点だけが異なる。
      expect(parsed.session).toEqual({
        ...session,
        problem: { ...problem, id: `link-${problem.seed}` },
      })
    }
  })

  it('P169-URL-03: 最小リンク (?problem=1&seed=S) は文書化された既定になる', () => {
    const result = parseProblemFromSearch('?problem=1&seed=S')
    expect(result).not.toBeNull()
    if (result === null || !result.ok) {
      throw new Error('expected an ok session')
    }
    expect(result.session.problem.goal).toEqual({ type: 'make777' })
    expect(result.session.mode).toBe('scoreAttack')
    expect(result.session.battle).toBe(false)
    expect(result.session.difficulty).toBe('easy')
    expect(result.session.garbage).toBe(false)
  })

  it('P169-URL-04: 問題パラメータが無ければ null (通常起動) で、throw しない', () => {
    for (const search of [
      '',
      '?',
      '?foo=bar',
      '?problem=0&seed=S',
      '?seed=S',
    ]) {
      let result: ReturnType<typeof parseProblemFromSearch> | undefined
      expect(() => {
        result = parseProblemFromSearch(search)
      }).not.toThrow()
      expect(result).toBeNull()
    }
  })

  it('P169-URL-05: 不正なリンクは throw せず { ok: false } を返す', () => {
    const cases: [string, string][] = [
      ['seed 欠落', '?problem=1'],
      ['seed 空', '?problem=1&seed='],
      ['未知の goal', '?problem=1&seed=S&goal=bogus'],
      ['未知の mode', '?problem=1&seed=S&mode=bogus'],
      ['未知の players', '?problem=1&seed=S&players=bogus'],
      ['未知の difficulty', '?problem=1&seed=S&difficulty=bogus'],
      ['未知の garbage', '?problem=1&seed=S&garbage=maybe'],
      [
        'scoreWithinMoves で goalScore/goalMoves 欠落',
        '?problem=1&seed=S&goal=scoreWithinMoves',
      ],
      [
        'goalScore=0',
        '?problem=1&seed=S&goal=scoreWithinMoves&goalScore=0&goalMoves=9',
      ],
      [
        'goalScore が負',
        '?problem=1&seed=S&goal=scoreWithinMoves&goalScore=-5&goalMoves=9',
      ],
      [
        'goalScore が非数値',
        '?problem=1&seed=S&goal=scoreWithinMoves&goalScore=abc&goalMoves=9',
      ],
      [
        'goalMoves=0',
        '?problem=1&seed=S&goal=scoreWithinMoves&goalScore=500&goalMoves=0',
      ],
      [
        'goalMoves が負',
        '?problem=1&seed=S&goal=scoreWithinMoves&goalScore=500&goalMoves=-2',
      ],
      [
        'goalMoves が非数値',
        '?problem=1&seed=S&goal=scoreWithinMoves&goalScore=500&goalMoves=x',
      ],
    ]
    for (const [name, search] of cases) {
      let result: ReturnType<typeof parseProblemFromSearch> | undefined
      expect(() => {
        result = parseProblemFromSearch(search)
      }, name).not.toThrow()
      expect(result, name).not.toBeNull()
      expect(result && !result.ok, name).toBe(true)
      if (result && !result.ok) {
        expect(result.error.length, name).toBeGreaterThan(0)
      }
    }
  })

  it('P169-URL-06: buildProblemUrl は既存クエリを置換し、ハッシュを落とす', () => {
    const session: ProblemSession = sessionFromProblem({
      version: 1,
      id: 'x',
      cols: 5,
      rows: 10,
      seed: 'abc',
      goal: { type: 'make777' },
    })
    const url = buildProblemUrl(
      'https://example.com/play?old=1&other=2#frag',
      session
    )
    expect(url.startsWith('https://example.com/play?problem=1')).toBe(true)
    expect(url).not.toContain('#')
    expect(url).not.toContain('old=1')
    expect(url).not.toContain('other=2')
    const parsed = parseProblemFromSearch(new URL(url).search)
    expect(parsed).not.toBeNull()
    if (parsed !== null && parsed.ok) {
      expect(parsed.session.problem.seed).toBe('abc')
    } else {
      throw new Error('expected an ok session')
    }
  })

  it('P169-URL-07 (非対称の固定): 盤面のみの問題はリンク化できない — クエリの seed は空になり、パースは { ok: false }', () => {
    // 盤面明示の問題は URL に載らない (問題テキスト取り込みが補完経路)。
    // この非対称は意図的な仕様として固定する。
    const boardOnly: ProblemDefinition = {
      version: 1,
      id: 'board-only',
      cols: 5,
      rows: 10,
      board: Array.from({ length: 10 }, () => '.....'),
      goal: { type: 'clearTargets' },
    }
    const query = buildProblemQuery(sessionFromProblem(boardOnly))
    expect(new URLSearchParams(query.slice(1)).get('seed')).toBe('')
    const parsed = parseProblemFromSearch(query)
    expect(parsed).not.toBeNull()
    expect(parsed && !parsed.ok).toBe(true)
  })

  it('P169-URL-08: sessionFromProblem の既定 — battle 未指定は single、mode 未指定は scoreAttack、difficulty 未指定は easy、対戦+garbage 未指定は false', () => {
    const minimal: ProblemDefinition = {
      version: 1,
      id: 'min',
      cols: 5,
      rows: 10,
      seed: 's',
      goal: { type: 'make777' },
    }
    const single = sessionFromProblem(minimal)
    expect(single.battle).toBe(false)
    expect(single.mode).toBe('scoreAttack')
    expect(single.difficulty).toBe('easy')
    expect(single.garbage).toBe(false)

    const battle = sessionFromProblem({ ...minimal, battle: true })
    expect(battle.battle).toBe(true)
    expect(battle.garbage).toBe(false)

    const battleGarbage = sessionFromProblem({
      ...minimal,
      battle: true,
      garbage: true,
    })
    expect(battleGarbage.garbage).toBe(true)
  })

  it('TC-193-P-02: 対戦セッションの生成クエリはワイヤリテラル「players=battle」を含む (Issue #193)', () => {
    const session = sessionFromProblem({
      version: 1,
      id: 'link-battle',
      cols: 5,
      rows: 10,
      seed: 'b',
      goal: { type: 'clearTargets' },
      mode: 'timeAttack',
      battle: true,
      difficulty: 'normal',
      garbage: true,
    })
    const query = buildProblemQuery(session)
    // パースとの往復ではなく、生成側の文字列そのものを固定する
    // (キー名・値の改名は外部互換を壊すため)。
    expect(query).toContain('players=battle')
    expect(query.slice(1).split('&')).toContain('players=battle')
    expect(buildProblemUrl('https://example.com/play', session)).toContain(
      'players=battle'
    )
  })

  it('P169-URL-09: isShareableProblemSession — 共有リンクで表現できるのは純シード問題だけ (レビュー SHOULD-5)', () => {
    const pureSeed: ProblemDefinition = {
      version: 1,
      id: 'pure-seed',
      cols: 5,
      rows: 10,
      seed: 's',
      goal: { type: 'make777' },
    }
    // 純シード問題はリンクで完全に表現できる。
    expect(isShareableProblemSession(sessionFromProblem(pureSeed))).toBe(true)

    // 盤面のみの問題は seed が無くリンク化できない (URL-07)。
    const boardOnly: ProblemDefinition = {
      version: 1,
      id: 'board-only',
      cols: 5,
      rows: 10,
      board: Array.from({ length: 10 }, () => '.....'),
      goal: { type: 'clearTargets' },
    }
    expect(isShareableProblemSession(sessionFromProblem(boardOnly))).toBe(false)

    // seed + 盤面: リンクは盤面を黙って落として別の問題になるため不可。
    expect(
      isShareableProblemSession(
        sessionFromProblem({ ...pureSeed, board: boardOnly.board })
      )
    ).toBe(false)

    // seed + 明示配布列: リンクは配布列を黙って落とすため不可。
    expect(
      isShareableProblemSession(
        sessionFromProblem({
          ...pureSeed,
          dealt: [{ shape: 'single', values: [3] }],
        })
      )
    ).toBe(false)

    // seed が空文字でも不可。
    expect(
      isShareableProblemSession(sessionFromProblem({ ...pureSeed, seed: '' }))
    ).toBe(false)
  })

  it('QA319-06: 内部識別子は不変 — PROBLEM_QUERY_PARAM は "problem" のままで、共有 URL は従来通り "?problem=1" で始まり、そのまま解析できる (Issue #319: 変えたのは英語の表示文言だけで、kind / パラメータ名 / URL 形式は外部互換として残す)', () => {
    expect(PROBLEM_QUERY_PARAM).toBe('problem')
    const session = sessionFromProblem({
      version: 1,
      id: 'link-qa319',
      cols: 5,
      rows: 10,
      seed: 'qa319',
      goal: { type: 'make777' },
    })
    const query = buildProblemQuery(session)
    // 生成側の文字列そのものを固定する (先頭パラメータが problem=1)。
    expect(query.startsWith('?problem=1&')).toBe(true)
    expect(query.slice(1).split('&')[0]).toBe('problem=1')
    // 解析側も従来通り: 生成したクエリが ok セッションに戻る。
    const parsed = parseProblemFromSearch(query)
    expect(parsed).not.toBeNull()
    if (parsed === null || !parsed.ok) {
      throw new Error('expected an ok session')
    }
    expect(parsed.session.problem.seed).toBe('qa319')
  })
})
