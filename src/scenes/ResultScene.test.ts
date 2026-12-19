/**
 * ResultScene のユニットテスト (Issue #21)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  Graphics,
  Rectangle,
  Text,
  type FederatedPointerEvent,
  type TextStyle,
} from 'pixi.js'
import {
  CLICKABLE_FILL,
  CLICKABLE_FONT_FAMILY,
  OPERABLE_FONT_SIZE_PX,
} from './clickableStyle'
import {
  BEST_UPDATED_GAP_PX,
  KIFU_ROW_ALPHA,
  RESULT_DISABLED_TEXT_ALPHA,
  RESULT_INPUT_GRACE_MS,
  ResultScene,
  resultReplayEnPortraitMaxDisplayWidthPx,
  resultRowImageScale,
  resultRowTextAlpha,
  type ResultKind,
  type ResultSceneOptions,
} from './ResultScene'
import { KeyboardManager } from '../input/KeyboardManager'
import {
  backNavPosition,
  resultLayout,
  resultRowCenterY,
  RESULT_INFO_GLYPH_HEIGHT_PX,
  RESULT_INFO_ROW_PITCH_PX,
} from './layout'
import type { SoundManager } from '../audio/SoundManager'
import { UI_TEXT_PRIMARY } from '../constants/colors'
import { setLanguage } from '../lib/language'

describe('ResultScene', () => {
  let keyboard: KeyboardManager
  let scene: ResultScene
  let onRestart: ReturnType<typeof vi.fn>
  let onTitle: ReturnType<typeof vi.fn>
  let unsub: () => void

  // 入力猶予期間 (Issue #83) を実時間なしで制御するための共有 fake clock。
  // 既存テストは「猶予経過後の従来動作」を検証するので、beforeEach で
  // 構築直後に時計を猶予期間ちょうどまで進めておく。
  let nowValue = 0
  const fakeNow = (): number => nowValue

  function build(kind: ResultKind = 'cleared', score?: number): ResultScene {
    onRestart = vi.fn()
    onTitle = vi.fn()
    const s = new ResultScene({ kind, score, onRestart, onTitle, now: fakeNow })
    return s
  }

  beforeEach(() => {
    nowValue = 0
    keyboard = new KeyboardManager()
    keyboard.attach(window)
    scene = build('cleared', 1200)
    unsub = scene.attachInputs(keyboard)
    nowValue = RESULT_INPUT_GRACE_MS
  })

  afterEach(() => {
    unsub()
    keyboard.detach()
    if (!scene.destroyed) scene.destroy()
  })

  function fire(key: string): void {
    const ev = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(ev)
  }

  it('R で onRestart が呼ばれる', () => {
    fire('R')
    expect(onRestart).toHaveBeenCalledTimes(1)
    expect(onTitle).not.toHaveBeenCalled()
  })

  it('Enter (confirm) で onRestart が呼ばれる', () => {
    fire('Enter')
    expect(onRestart).toHaveBeenCalledTimes(1)
  })

  it('Escape (cancel) で onTitle が呼ばれる', () => {
    fire('Escape')
    expect(onTitle).toHaveBeenCalledTimes(1)
    expect(onRestart).not.toHaveBeenCalled()
  })

  it('未対応キーは何も呼ばれない', () => {
    fire('1')
    fire('a')
    expect(onRestart).not.toHaveBeenCalled()
    expect(onTitle).not.toHaveBeenCalled()
  })

  it('score 省略でもコンストラクタが通る', () => {
    unsub()
    scene.destroy()
    scene = build('gameover')
    unsub = scene.attachInputs(keyboard)
    expect(scene.children.length).toBeGreaterThanOrEqual(1)
  })

  it('全 kind でコンストラクタが通る', () => {
    const kinds: ResultKind[] = ['cleared', 'gameover', 'win', 'lose']
    for (const k of kinds) {
      const s = new ResultScene({
        kind: k,
        score: 0,
        onRestart: () => {},
        onTitle: () => {},
      })
      expect(s.children.length).toBeGreaterThanOrEqual(1)
      s.destroy()
    }
  })

  it('unsubscribe 後はキーが効かない', () => {
    unsub()
    fire('R')
    fire('Escape')
    expect(onRestart).not.toHaveBeenCalled()
    expect(onTitle).not.toHaveBeenCalled()
  })
})

describe('ResultScene の経過時間表示 (TD108-TIME-05, Issue #108)', () => {
  interface ResultInternals {
    headline: Text
  }
  const internals = (s: ResultScene): ResultInternals =>
    s as unknown as ResultInternals

  const scenes: ResultScene[] = []
  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
  })

  function build(opts: {
    kind: ResultKind
    score?: number
    elapsedMs?: number
  }): ResultScene {
    const s = new ResultScene({
      ...opts,
      onRestart: () => {},
      onTitle: () => {},
    })
    scenes.push(s)
    return s
  }

  function allTexts(s: ResultScene): string[] {
    return s.children
      .filter((c): c is Text => c instanceof Text)
      .map(c => c.text)
  }

  // Issue #228: 時間/スコア/手数は統合情報ブロック (ResultInfoDisplay) が
  // TIME / SCORE / MOVES の 3 行で持ち、値は getRowStrings() で読む。
  it('TA-02 (旧 TD108-TIME-05a): timeAttack は見出し「クリア」と情報ブロックの TIME 行 1:01.001 を出す', () => {
    const s = build({ kind: 'timeAttack', elapsedMs: 61001 })
    expect(internals(s).headline.text).toBe('クリア')
    expect(internals(s).headline.text).not.toBe('777達成!')
    expect(s.info.getRowStrings()).toEqual([['1:01.001', '', '']])
  })

  it('TD108-TIME-05b: gameover でも elapsedMs があれば TIME 行に値が入る (SCORE 行は空)', () => {
    const s = build({ kind: 'gameover', elapsedMs: 5000 })
    expect(internals(s).headline.text).toBe('ゲームオーバー')
    expect(s.info.getRowStrings()).toEqual([['0:05.000', '', '']])
    expect(allTexts(s).some(t => t.startsWith('SCORE:'))).toBe(false)
  })

  it('TD108-TIME-05c: win / lose でも elapsedMs があれば TIME 行に値が入る', () => {
    const win = build({ kind: 'win', elapsedMs: 5000 })
    expect(internals(win).headline.text).toBe('あなたの勝ち')
    expect(win.info.getRowStrings()[0][0]).toBe('0:05.000')
    const lose = build({ kind: 'lose', elapsedMs: 5000 })
    expect(internals(lose).headline.text).toBe('あなたの負け')
    expect(lose.info.getRowStrings()[0][0]).toBe('0:05.000')
  })

  it('TD108-TIME-05d: score と elapsedMs の両方があれば TIME 行と SCORE 行の両方に値が入る (TIME が先頭行)', () => {
    const s = build({ kind: 'gameover', score: 999, elapsedMs: 5000 })
    expect(s.info.getRowStrings()).toEqual([['0:05.000', '000999', '']])
    expect(allTexts(s).some(t => t.startsWith('SCORE:'))).toBe(false)
  })

  it('TD108-TIME-05e: gameover で score だけなら SCORE 行のみに値が入り TIME 行は空', () => {
    const s = build({ kind: 'gameover', score: 1234 })
    expect(s.info.getRowStrings()).toEqual([['', '001234', '']])
    expect(allTexts(s).some(t => t.startsWith('TIME:'))).toBe(false)
  })
})

describe('ResultScene 入力猶予期間 (Issue #83)', () => {
  // DI した now を進める方式 (実時間 wait は使わない)。
  let t = 0
  let graceKeyboard: KeyboardManager
  let graceScene: ResultScene
  let graceOnRestart: ReturnType<typeof vi.fn>
  let graceOnTitle: ReturnType<typeof vi.fn>
  let gracePlaySfx: ReturnType<typeof vi.fn>
  let graceUnsub: () => void

  function fireKey(key: string): void {
    const ev = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(ev)
  }

  // ハンドラは引数を使わないため、イベントオブジェクトはスタブで足りる。
  const stubPointerEvent = {} as FederatedPointerEvent

  /** 操作行のノードを [retry] の順で返す (Issue #228)。「タイトルへ」は
   * Issue #235 で右下スタックを離れ、左上の BackButton になった。 */
  function actionRowNodes(s: ResultScene): import('pixi.js').Container[] {
    const rows = (
      s as unknown as {
        rows: { kind: string; node: import('pixi.js').Container }[]
      }
    ).rows
    return ['retry'].map(k => {
      const row = rows.find(r => r.kind === k)
      if (!row) throw new Error(`操作行 ${k} が見つからない`)
      return row.node
    })
  }

  /** 左上「タイトルへ」(BackButton、Issue #235) のラベルへ pointertap を送る。 */
  function tapTitleBack(s: ResultScene): void {
    const label = s.titleBackButton.children.find(c => c instanceof Text)
    if (!label) throw new Error('タイトルへ のラベル Text が見つからない')
    label.emit('pointertap', stubPointerEvent)
  }

  beforeEach(() => {
    t = 0
    graceOnRestart = vi.fn()
    graceOnTitle = vi.fn()
    gracePlaySfx = vi.fn()
    const soundManager = { playSfx: gracePlaySfx } as unknown as SoundManager
    graceKeyboard = new KeyboardManager()
    graceKeyboard.attach(window)
    graceScene = new ResultScene({
      kind: 'gameover',
      onRestart: graceOnRestart,
      onTitle: graceOnTitle,
      soundManager,
      now: () => t,
    })
    graceUnsub = graceScene.attachInputs(graceKeyboard)
  })

  afterEach(() => {
    graceUnsub()
    graceKeyboard.detach()
    if (!graceScene.destroyed) graceScene.destroy()
  })

  it('QA83-R01: 猶予期間内 (表示後 999ms) の操作行ノードと左上「タイトルへ」の pointertap では onRestart / onTitle も ui-select も発火しない', () => {
    t = RESULT_INPUT_GRACE_MS - 1
    const [restartRow] = actionRowNodes(graceScene)
    restartRow.emit('pointertap', stubPointerEvent)
    tapTitleBack(graceScene)
    expect(graceOnRestart).not.toHaveBeenCalled()
    expect(graceOnTitle).not.toHaveBeenCalled()
    expect(gracePlaySfx).not.toHaveBeenCalledWith('ui-select')
  })

  it('QA83-R02: 猶予期間内 (表示後 999ms) の Esc / R / Enter / Space では onTitle / onRestart が発火しない', () => {
    t = RESULT_INPUT_GRACE_MS - 1
    fireKey('Escape')
    fireKey('R')
    fireKey('Enter')
    fireKey(' ')
    expect(graceOnTitle).not.toHaveBeenCalled()
    expect(graceOnRestart).not.toHaveBeenCalled()
    expect(gracePlaySfx).not.toHaveBeenCalledWith('ui-select')
  })

  it('QA83-R03: 境界 (表示後ちょうど 1000ms) 以降は Esc で onTitle、R で onRestart が発火する', () => {
    t = RESULT_INPUT_GRACE_MS
    fireKey('Escape')
    expect(graceOnTitle).toHaveBeenCalledTimes(1)
    fireKey('R')
    expect(graceOnRestart).toHaveBeenCalledTimes(1)
  })

  it('QA83-R04: 境界 (表示後ちょうど 1000ms) 以降は操作行ノードと左上「タイトルへ」の pointertap が発火する', () => {
    t = RESULT_INPUT_GRACE_MS
    // 左上「タイトルへ」(BackButton) は update() の入力反転で有効化
    // される (Issue #235)。実機では毎フレーム update が回る。
    graceScene.update()
    const [restartRow] = actionRowNodes(graceScene)
    tapTitleBack(graceScene)
    expect(graceOnTitle).toHaveBeenCalledTimes(1)
    expect(gracePlaySfx).toHaveBeenCalledWith('ui-select')
    restartRow.emit('pointertap', stubPointerEvent)
    expect(graceOnRestart).toHaveBeenCalledTimes(1)
  })

  it('QA83-R05: 入力なしで時刻だけ進めても何も発火しない (自動遷移が無いこと)', () => {
    t = RESULT_INPUT_GRACE_MS * 60
    expect(graceOnRestart).not.toHaveBeenCalled()
    expect(graceOnTitle).not.toHaveBeenCalled()
    expect(gracePlaySfx).not.toHaveBeenCalled()
  })

  // Issue #197 / #228 で追随: 猶予期間中も pointerover/out の受付自体は
  // 従来通り (例外なし・コールバックなし) だが、hover ハイライトは
  // 出さず無効表示を維持する (フォールバック文字のスタイル不変・
  // ノード alpha 0.35・cursor default、hovered は立たない)。
  it('QA83-R06: 猶予期間内の hover (pointerover/out) はスタイル・alpha・cursor を変えず、コールバックも発火しない', () => {
    t = RESULT_INPUT_GRACE_MS - 1
    const [restartRow] = actionRowNodes(graceScene)
    const row = (
      graceScene as unknown as {
        rows: { kind: string; text: Text | null; hovered: boolean }[]
      }
    ).rows.find(r => r.kind === 'retry')
    const baseStyle = row?.text?.style
    expect(() => {
      restartRow.emit('pointerover', stubPointerEvent)
    }).not.toThrow()
    expect(row?.text?.style).toBe(baseStyle)
    // hover 状態そのものは保持される (反転時に hover 表示になる)。
    expect(row?.hovered).toBe(true)
    expect(restartRow.alpha).toBe(0.35)
    expect(restartRow.cursor).toBe('default')
    expect(() => {
      restartRow.emit('pointerout', stubPointerEvent)
    }).not.toThrow()
    expect(row?.text?.style).toBe(baseStyle)
    expect(restartRow.alpha).toBe(0.35)
    expect(restartRow.cursor).toBe('default')
    expect(graceOnRestart).not.toHaveBeenCalled()
    expect(graceOnTitle).not.toHaveBeenCalled()
  })
})

describe('ResultScene.applyLayout (Issue #97)', () => {
  // Issue #228: 操作行は MENU 画像 (フォールバックは文字) の縦スタック。
  // 行ピッチ = タイトルメインメニューの行ピッチ (landscape 60 /
  // portrait 62)、判定矩形は幅 520 で右端アンカー。
  const ROW_PITCH = 60
  const ROW_PITCH_PORTRAIT = 62

  interface RowShape {
    kind: string
    node: import('pixi.js').Container
    text: Text | null
    isKifu: boolean
  }
  interface ResultInternals {
    headline: Text
    rows: RowShape[]
  }
  const internals = (s: ResultScene): ResultInternals =>
    s as unknown as ResultInternals

  // ResultScene は背景レイヤーを一切持たない (背景はステージの
  // backdrop が担う)。子は headline / score / ボタンだけで構成される。
  let t = 0
  const scenes: ResultScene[] = []

  function buildWithClock(
    kind: ResultKind = 'cleared',
    score?: number
  ): {
    s: ResultScene
    onRestart: ReturnType<typeof vi.fn>
    onTitle: ReturnType<typeof vi.fn>
  } {
    const onRestart = vi.fn()
    const onTitle = vi.fn()
    const s = new ResultScene({
      kind,
      score,
      onRestart,
      onTitle,
      now: () => t,
    })
    scenes.push(s)
    return { s, onRestart, onTitle }
  }

  function build(kind: ResultKind = 'cleared', score?: number): ResultScene {
    return buildWithClock(kind, score).s
  }

  function fireKey(key: string): void {
    const ev = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(ev)
  }

  const stubPointerEvent = {} as FederatedPointerEvent

  /** 右下スタックの操作行エントリを返す (Issue #228)。Issue #235 で
   * 「タイトルへ」はスタックを離れたため、ここに残るのは retry のみ
   * (棋譜行は isKifu 側)。 */
  function actionRows(s: ResultScene): RowShape[] {
    return internals(s).rows.filter(r => !r.isKifu)
  }

  /** 左上「タイトルへ」(BackButton、Issue #235) のラベルへ pointertap を送る。 */
  function tapTitleBack(s: ResultScene): void {
    const label = s.titleBackButton.children.find(c => c instanceof Text)
    if (!label) throw new Error('タイトルへ のラベル Text が見つからない')
    label.emit('pointertap', stubPointerEvent)
  }

  /** 全子孫 Text の文言 (見出し + 情報ラベル + フォールバック行)。 */
  function textContents(s: ResultScene): string[] {
    const out: string[] = []
    const walk = (o: unknown): void => {
      const obj = o as { text?: unknown; children?: unknown[] }
      if (typeof obj.text === 'string') out.push(obj.text)
      for (const c of obj.children ?? []) walk(c)
    }
    walk(s)
    return out
  }

  beforeEach(() => {
    t = 0
  })

  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
  })

  it('TC-97-R-01: 生成直後 (landscape) は headline −120 / 行中心 [267] (右下スタックは もう一度 のみ、Issue #235) で、node.x=392・判定は Rectangle(−520, −30, 520, 60)', () => {
    const s = build('cleared', 1200)
    const ints = internals(s)
    expect(ints.headline.y).toBe(-120)
    const rows = actionRows(s)
    expect(rows.map(r => r.kind)).toEqual(['retry'])
    expect(rows.map(r => r.node.y)).toEqual([267])
    for (const r of rows) {
      expect(r.node.x).toBe(392)
      expect(r.node.hitArea).toEqual(new Rectangle(-520, -30, 520, 60))
      // フォールバック文字は右寄せアンカー (1, 0.5)。
      expect(r.text?.anchor.x).toBe(1)
      expect(r.text?.anchor.y).toBe(0.5)
    }
    // 最下行の下端は行数によらず 297 (Issue #224 の不変条件)。
    expect(rows[0].node.y + ROW_PITCH / 2).toBe(297)
    // 子の構成は [headline, 情報ブロック, 下線 Graphics, 左上タイトルへ
    // (BackButton), ...行ノード]。
    expect(s.children[0]).toBe(ints.headline)
    expect(s.children[1]).toBe(s.info)
    expect(s.children[2]).toBeInstanceOf(Graphics)
    expect(s.children[3]).toBe(s.titleBackButton)
    expect(s.children.slice(4)).toEqual(rows.map(r => r.node))
  })

  it('TC-97-R-02: applyLayout(portrait) で headline −220 / 行中心 [311]、node.x=202、判定は Rectangle(−520, −31, 520, 62) になる', () => {
    const s = build('cleared', 1200)
    s.applyLayout('portrait')
    const ints = internals(s)
    expect(ints.headline.y).toBe(-220)
    const rows = actionRows(s)
    expect(rows.map(r => r.node.y)).toEqual([311])
    for (const r of rows) {
      expect(r.node.x).toBe(202)
      expect(r.node.hitArea).toEqual(new Rectangle(-520, -31, 520, 62))
      expect(r.text?.anchor.x).toBe(1)
      expect(r.text?.anchor.y).toBe(0.5)
    }
    // 最下行の下端は portrait でも行数によらず 342。
    expect(rows[0].node.y + ROW_PITCH_PORTRAIT / 2).toBe(342)
  })

  it('TC-97-R-03: portrait 配置は行ノード + 判定矩形で 420×740 フレーム (中心原点・半フレーム 370) の上下に収まる', () => {
    const s = build('cleared', 1200)
    s.applyLayout('portrait')
    const ints = internals(s)
    const rows = actionRows(s)
    // 順序: headline < 先頭行。
    expect(ints.headline.y).toBeLessThan(rows[0].node.y)
    // 右端 = node.x = 202 (半フレーム幅 210 以下)。
    // ※ 判定矩形の左端は portrait ではフレーム外へはみ出すのが仕様
    // (デザイン O8: 左端のフレーム内包は固定しない)。
    for (const r of rows) {
      expect(r.node.x).toBe(202)
      expect(r.node.x).toBeLessThanOrEqual(210)
      expect(r.node.hitArea).toEqual(new Rectangle(-520, -31, 520, 62))
    }
    // 最下行の下端 = 中心 + 31 = 342 (半フレーム 370 以下)。
    const lastBottom = rows[rows.length - 1].node.y + ROW_PITCH_PORTRAIT / 2
    expect(lastBottom).toBe(342)
    expect(lastBottom).toBeLessThanOrEqual(370)
    // n=1 の先頭行の上端 = 311 − 31 = 280 (フレーム上端 −370 以上)。
    const firstTop = rows[0].node.y - ROW_PITCH_PORTRAIT / 2
    expect(firstTop).toBe(280)
    expect(firstTop).toBeGreaterThanOrEqual(-370)
    expect(ints.headline.y).toBe(-220)
    expect(ints.headline.y).toBeGreaterThanOrEqual(-370)
  })

  it('TC-97-R-04: landscape 配置は行ノード + 判定矩形で 800×650 フレーム (半フレーム 325) に収まる', () => {
    const s = build('cleared', 1200)
    const rows = actionRows(s)
    for (const r of rows) {
      // 判定の左端 = 392 − 520 = −128 (フレーム左端 −400 以上)。
      expect(r.node.x - 520).toBe(-128)
      expect(r.node.x - 520).toBeGreaterThanOrEqual(-400)
      // 右端 = 392 (フレーム右端 400 以下)。
      expect(r.node.x).toBe(392)
      expect(r.node.x).toBeLessThanOrEqual(400)
    }
    // 最下行の下端 = 267 + 30 = 297 (半フレーム 325 以下)。
    const lastBottom = rows[rows.length - 1].node.y + ROW_PITCH / 2
    expect(lastBottom).toBe(297)
    expect(lastBottom).toBeLessThanOrEqual(325)
  })

  it('TC-97-R-05: portrait→landscape で初期値に、landscape→portrait で portrait 値に完全復帰する (中心 [267]↔[311]、x 392↔202)', () => {
    const s = build('cleared', 1200)
    const ints = internals(s)
    s.applyLayout('portrait')
    s.applyLayout('landscape')
    expect(ints.headline.y).toBe(-120)
    expect(actionRows(s).map(r => r.node.y)).toEqual([267])
    expect(actionRows(s).map(r => r.node.x)).toEqual([392])
    s.applyLayout('portrait')
    expect(ints.headline.y).toBe(-220)
    expect(actionRows(s).map(r => r.node.y)).toEqual([311])
    expect(actionRows(s).map(r => r.node.x)).toEqual([202])
  })

  it('TC-97-R-06: 同モード (portrait) の連続適用は冪等で、要素の二重追加もなく、子は [headline, 情報, 下線 Graphics 1, 左上タイトルへ, 行ノード 1] の 5 個', () => {
    const s = build('cleared', 1200)
    s.applyLayout('portrait')
    const ints = internals(s)
    const snapshot = {
      headlineY: ints.headline.y,
      centerYs: actionRows(s).map(r => r.node.y),
      nodeXs: actionRows(s).map(r => r.node.x),
      childCount: s.children.length,
    }
    s.applyLayout('portrait')
    s.applyLayout('portrait')
    expect(ints.headline.y).toBe(snapshot.headlineY)
    expect(actionRows(s).map(r => r.node.y)).toEqual(snapshot.centerYs)
    expect(actionRows(s).map(r => r.node.x)).toEqual(snapshot.nodeXs)
    expect(s.children.length).toBe(snapshot.childCount)
    // 子は headline + 情報ブロック + 下線 Graphics + 左上タイトルへ
    // (BackButton) + 操作行 1 = 5 個。
    // Graphics は下線の 1 つだけ (行の枠 Graphics は廃止)。
    expect(s.children.length).toBe(5)
    expect(s.children.filter(c => c instanceof Graphics).length).toBe(1)
    expect(s.children.filter(c => c instanceof Text).length).toBe(1)
  })

  it('TC-97-R-07: score 無し (win) では情報ブロックの全行が空文字で、往復適用でも例外なく headline / 操作行が新しい中心へ動く', () => {
    const s = build('win')
    const ints = internals(s)
    expect(s.info.getRowStrings()).toEqual([['', '', '']])
    expect(() => {
      s.applyLayout('portrait')
    }).not.toThrow()
    expect(ints.headline.y).toBe(-220)
    expect(actionRows(s).map(r => r.node.y)).toEqual([311])
    expect(() => {
      s.applyLayout('landscape')
    }).not.toThrow()
    expect(actionRows(s).map(r => r.node.y)).toEqual([267])
  })

  it('TC-97-R-08: 背景レイヤーは持たず、構築・両モードの applyLayout 後も children は [headline, 情報, 下線, 左上タイトルへ, ...行ノード] の構成を保つ (Graphics は下線 1 つだけ、children[0] は headline)', () => {
    const s = build('cleared', 1200)
    const ints = internals(s)
    // ResultScene は背景 (全面写真 + グレード) を自前では持たない。
    // 背景はステージの backdrop (main.ts の refreshLayout がビュー
    // 寸法へ cover) が担う。
    const expectChildSet = (): void => {
      expect(s.children[0]).toBe(ints.headline)
      expect(s.children[0]).toBeInstanceOf(Text)
      expect(s.children[1]).toBe(s.info)
      expect(s.children.length).toBe(5)
      expect(s.children.filter(c => c instanceof Graphics).length).toBe(1)
      expect(s.children[3]).toBe(s.titleBackButton)
      expect(s.children.slice(4)).toEqual(actionRows(s).map(r => r.node))
    }
    expectChildSet()
    expect(() => s.applyLayout('portrait')).not.toThrow()
    expectChildSet()
    expect(() => s.applyLayout('landscape')).not.toThrow()
    expectChildSet()
  })

  // TC-97-R-09 (envSprite / grade のスタブ注入追随テスト) は、ResultScene
  // がシーン所有の背景レイヤーを持たなくなったため削除した。

  it('TC-97-R-10: applyLayout は入力猶予期間をリセットしない (適用後も 999ms は遮断、1000ms で発火)', () => {
    t = 0
    const { s, onRestart, onTitle } = buildWithClock('gameover')
    const kb = new KeyboardManager()
    kb.attach(window)
    const unsub = s.attachInputs(kb)
    try {
      t = 500
      s.applyLayout('portrait')
      t = RESULT_INPUT_GRACE_MS - 1
      fireKey('R')
      fireKey('Escape')
      const [restartRow] = actionRows(s)
      restartRow.node.emit('pointertap', stubPointerEvent)
      expect(onRestart).not.toHaveBeenCalled()
      expect(onTitle).not.toHaveBeenCalled()
      t = RESULT_INPUT_GRACE_MS
      fireKey('R')
      expect(onRestart).toHaveBeenCalledTimes(1)
    } finally {
      unsub()
      kb.detach()
    }
  })

  it('TC-97-R-11: 猶予経過後の portrait では移動した操作行ノードが発火し、往復後も R / Escape が効く', () => {
    t = 0
    const { s, onRestart, onTitle } = buildWithClock('cleared', 1200)
    const kb = new KeyboardManager()
    kb.attach(window)
    const unsub = s.attachInputs(kb)
    try {
      t = RESULT_INPUT_GRACE_MS
      s.applyLayout('portrait')
      const [restartRow] = actionRows(s)
      restartRow.node.emit('pointertap', stubPointerEvent)
      expect(onRestart).toHaveBeenCalledTimes(1)
      // 左上「タイトルへ」は update() の入力反転で有効化される (Issue #235)。
      s.update()
      tapTitleBack(s)
      expect(onTitle).toHaveBeenCalledTimes(1)
      // portrait→landscape 往復後もキーボード操作が効く。
      s.applyLayout('landscape')
      fireKey('R')
      expect(onRestart).toHaveBeenCalledTimes(2)
      fireKey('Escape')
      expect(onTitle).toHaveBeenCalledTimes(2)
    } finally {
      unsub()
      kb.detach()
    }
  })

  it('TC-97-R-11b: portrait では操作行ノードの hitArea が新しい中心へ移り、旧 landscape 中心はもう一度行ローカルで当たらない', () => {
    // emit による発火確認 (R-11) は Pixi のヒットテストを経由しないため、
    // ここでは判定矩形そのものが新しい座標にあることを固定する。
    const s = build('cleared', 1200)
    const [retryRow] = actionRows(s)
    s.applyLayout('portrait')
    // 判定矩形は右端アンカー原点から左へ 520、高さ 62。
    expect(retryRow.node.hitArea).toEqual(new Rectangle(-520, -31, 520, 62))
    const hit = retryRow.node.hitArea as Rectangle
    // 旧 landscape のもう一度行中心 (392, 267) は、portrait の
    // もう一度行中心 (202, 311) 基準のローカル座標では (190, −44)。
    expect(392 - retryRow.node.x).toBe(190)
    expect(267 - retryRow.node.y).toBe(-44)
    expect(hit.contains(190, -44)).toBe(false)
    // 右端の内側は当たり、左端・上下の 1px 外は当たらない。
    expect(hit.contains(-1, 0)).toBe(true)
    expect(hit.contains(-521, 0)).toBe(false)
    expect(hit.contains(0, 32)).toBe(false)
    expect(hit.contains(0, -32)).toBe(false)
  })

  it('TC-97-R-12: headline の文言は kind ごとに固定される', () => {
    const cases: [ResultKind, string][] = [
      ['cleared', 'クリア'],
      ['gameover', 'ゲームオーバー'],
      ['win', 'あなたの勝ち'],
      ['lose', 'あなたの負け'],
    ]
    for (const [kind, expected] of cases) {
      const s = build(kind)
      expect(internals(s).headline.text).toBe(expected)
      expect(textContents(s)).toContain(expected)
    }
  })

  it('TC-97-R-13: score の有無は score 引数で決まる (score:1200 で情報ブロックの SCORE 行が 001200、無しでは全行空)', () => {
    // ResultScene は score === undefined かどうかでのみ分岐する。
    // kind → score 有無の対応付けは呼び出し側 (main.ts の showResult) の責務。
    const withScore = build('cleared', 1200)
    expect(withScore.info.getRowStrings()).toEqual([['', '001200', '']])
    expect(textContents(withScore)).not.toContain('SCORE: 1200')

    for (const kind of ['win', 'lose'] as const) {
      const s = build(kind)
      expect(s.info.getRowStrings()).toEqual([['', '', '']])
      const contents = textContents(s)
      expect(contents.some(c => c.startsWith('SCORE:'))).toBe(false)
    }
  })

  it('TC-97-R-14: portrait→landscape 往復で全 Text の文言は変わらない', () => {
    const s = build('cleared', 1200)
    const before = textContents(s)
    s.applyLayout('portrait')
    s.applyLayout('landscape')
    expect(textContents(s)).toEqual(before)
  })
})

// ----------------------------------------------------------------------
// 観点 #64: ResultScene の棋譜行 (Issue #168)
// ----------------------------------------------------------------------

describe('ResultScene の棋譜行 (#64, Issue #168)', () => {
  interface RawRow {
    kind: string
    node: import('pixi.js').Container
    text: Text | null
    isKifu: boolean
  }
  interface KifuRowView {
    action: string
    node: import('pixi.js').Container
    text: Text | null
  }
  interface KifuInternals {
    rows: RawRow[]
    kifuRows: KifuRowView[]
    actionRows: KifuRowView[]
  }
  // Issue #228: 行は単一の rows 配列 (kind で判別)。旧 actionRows /
  // kifuRows の見え方へ変換して既存の観点を保つ。
  const internalsOf = (s: ResultScene): KifuInternals => {
    const raw = (s as unknown as { rows: RawRow[] }).rows
    const view = (r: RawRow): KifuRowView => ({
      action: r.kind,
      node: r.node,
      text: r.text,
    })
    return {
      rows: raw,
      kifuRows: raw.filter(r => r.isKifu).map(view),
      actionRows: raw.filter(r => !r.isKifu).map(view),
    }
  }

  let kb: KeyboardManager
  let nowValue = 0
  const fakeNow = (): number => nowValue

  beforeEach(() => {
    nowValue = 0
    kb = new KeyboardManager()
    kb.attach(window)
  })

  afterEach(() => {
    kb.detach()
  })

  function fire(key: string): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    )
  }

  it('コールバックが無い結果では棋譜行は存在せず、1/2/3 は inert', () => {
    const s = new ResultScene({
      kind: 'gameover',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      now: fakeNow,
    })
    expect(internalsOf(s).kifuRows).toEqual([])
    const unsub = s.attachInputs(kb)
    nowValue = RESULT_INPUT_GRACE_MS
    fire('1')
    fire('2')
    fire('3')
    unsub()
    s.destroy()
  })

  it('コールバックがある行だけが作られ、1/2 が対応するコールバックを呼ぶ', () => {
    const onKifuYaml = vi.fn()
    const onReplay = vi.fn()
    const s = new ResultScene({
      kind: 'gameover',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      onKifuYaml,
      onReplay,
      now: fakeNow,
    })
    const rows = internalsOf(s).kifuRows
    expect(rows.map(r => r.action)).toEqual(['yaml', 'replay'])
    expect(rows.map(r => r.text?.text)).toEqual(['棋譜', 'リプレイ再生'])
    const unsub = s.attachInputs(kb)
    nowValue = RESULT_INPUT_GRACE_MS
    fire('1')
    expect(onKifuYaml).toHaveBeenCalledTimes(1)
    expect(onReplay).not.toHaveBeenCalled()
    fire('2')
    expect(onReplay).toHaveBeenCalledTimes(1)
    fire('3')
    expect(onReplay).toHaveBeenCalledTimes(1)
    unsub()
    s.destroy()
  })

  it('TC-226-R-195: 両コールバック時、右下スタックは均一ピッチ 60 で、棋譜 は index 1・リプレイは index 2 に来る (Issue #195 / #226 / #228 / #235)', () => {
    const s = new ResultScene({
      kind: 'gameover',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      onKifuYaml: vi.fn(),
      onReplay: vi.fn(),
      now: fakeNow,
    })
    const ints = internalsOf(s)
    const rows = [...ints.actionRows, ...ints.kifuRows]
    expect(rows.map(r => r.text?.text)).toEqual([
      'もう一度',
      '棋譜',
      'リプレイ再生',
    ])
    // 全行の kind 順は [retry, yaml, replay] で固定 (「タイトルへ」は
    // Issue #235 で左上の BackButton へ移り、行には含まれない)。
    expect(ints.rows.map(r => r.kind)).toEqual(['retry', 'yaml', 'replay'])
    // landscape n=3 のスタック中心は [147, 207, 267] で均一 60。
    expect(rows.map(r => r.node.y)).toEqual([147, 207, 267])
    // 棋譜 は index 1 (y=207)、リプレイは index 2 (y=267)。
    expect(ints.kifuRows[0].node.y).toBe(207)
    expect(ints.kifuRows[1].node.y).toBe(267)
    expect(ints.kifuRows[1].node.y - ints.kifuRows[0].node.y).toBe(60)
    s.destroy()
  })

  it('setKifuActions で棋譜行を後付けできる (対戦棋譜の遅延確定, PR #171 #3)', () => {
    const s = new ResultScene({
      kind: 'win',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      now: fakeNow,
    })
    expect(internalsOf(s).kifuRows).toEqual([])
    const unsub = s.attachInputs(kb)
    nowValue = RESULT_INPUT_GRACE_MS
    const onKifuYaml = vi.fn()
    const onReplay = vi.fn()
    s.setKifuActions({ onKifuYaml, onReplay })
    expect(internalsOf(s).kifuRows.map(r => r.action)).toEqual([
      'yaml',
      'replay',
    ])
    expect(internalsOf(s).kifuRows.map(r => r.text?.text)).toEqual([
      '棋譜',
      'リプレイ再生',
    ])
    fire('1')
    expect(onKifuYaml).toHaveBeenCalledTimes(1)
    fire('2')
    expect(onReplay).toHaveBeenCalledTimes(1)
    fire('3')
    expect(onReplay).toHaveBeenCalledTimes(1)
    unsub()
    s.destroy()
  })

  it('一部のコールバックだけでもその行だけが作られ、欠けたキーは inert', () => {
    const onReplay = vi.fn()
    const s = new ResultScene({
      kind: 'win',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      onReplay,
      now: fakeNow,
    })
    expect(internalsOf(s).kifuRows.map(r => r.action)).toEqual(['replay'])
    // 行が 1 つだけでも番号は繰り上がらない (リプレイは常に [2])。
    expect(internalsOf(s).kifuRows[0].text?.text).toBe('リプレイ再生')
    const unsub = s.attachInputs(kb)
    nowValue = RESULT_INPUT_GRACE_MS
    fire('1')
    expect(onReplay).not.toHaveBeenCalled()
    fire('2')
    expect(onReplay).toHaveBeenCalledTimes(1)
    fire('3')
    expect(onReplay).toHaveBeenCalledTimes(1)
    unsub()
    s.destroy()
  })

  it('YAML のコールバックだけでもその行だけが作られ、2/3 は inert (YAML のみ, Issue #195)', () => {
    const onKifuYaml = vi.fn()
    const s = new ResultScene({
      kind: 'win',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      onKifuYaml,
      now: fakeNow,
    })
    const rows = internalsOf(s).kifuRows
    expect(rows.map(r => r.action)).toEqual(['yaml'])
    expect(rows.map(r => r.text?.text)).toEqual(['棋譜'])
    const unsub = s.attachInputs(kb)
    nowValue = RESULT_INPUT_GRACE_MS
    fire('1')
    expect(onKifuYaml).toHaveBeenCalledTimes(1)
    fire('2')
    expect(onKifuYaml).toHaveBeenCalledTimes(1)
    fire('3')
    expect(onKifuYaml).toHaveBeenCalledTimes(1)
    unsub()
    s.destroy()
  })

  it('setKifuActions で既存の行がある場合は行を作り直さず、コールバックだけが差し替わる', () => {
    const oldOnKifuYaml = vi.fn()
    const oldOnReplay = vi.fn()
    const s = new ResultScene({
      kind: 'win',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      onKifuYaml: oldOnKifuYaml,
      onReplay: oldOnReplay,
      now: fakeNow,
    })
    expect(internalsOf(s).kifuRows.map(r => r.action)).toEqual([
      'yaml',
      'replay',
    ])
    const nodesBefore = internalsOf(s).rows.map(r => r.node)
    const newOnKifuYaml = vi.fn()
    const newOnReplay = vi.fn()
    s.setKifuActions({ onKifuYaml: newOnKifuYaml, onReplay: newOnReplay })
    // 行の数・並びは変わらない (二重追加されない)。Issue #228: 行ノードの
    // 同一性も保たれる (作り直しではなくコールバック差し替えだけ)。
    expect(internalsOf(s).kifuRows.map(r => r.action)).toEqual([
      'yaml',
      'replay',
    ])
    expect(internalsOf(s).rows.map(r => r.node)).toEqual(nodesBefore)
    expect(internalsOf(s).kifuRows.map(r => r.text?.text)).toEqual([
      '棋譜',
      'リプレイ再生',
    ])
    const unsub = s.attachInputs(kb)
    nowValue = RESULT_INPUT_GRACE_MS
    fire('1')
    expect(newOnKifuYaml).toHaveBeenCalledTimes(1)
    expect(oldOnKifuYaml).not.toHaveBeenCalled()
    fire('2')
    expect(newOnReplay).toHaveBeenCalledTimes(1)
    expect(oldOnReplay).not.toHaveBeenCalled()
    unsub()
    s.destroy()
  })

  it('setKifuActions でコールバックを外すと、そのキーは inert になる', () => {
    const onKifuYaml = vi.fn()
    const onReplay = vi.fn()
    const s = new ResultScene({
      kind: 'win',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      onKifuYaml,
      onReplay,
      now: fakeNow,
    })
    expect(internalsOf(s).kifuRows.map(r => r.action)).toEqual([
      'yaml',
      'replay',
    ])
    const newOnKifuYaml = vi.fn()
    s.setKifuActions({ onKifuYaml: newOnKifuYaml })
    const unsub = s.attachInputs(kb)
    nowValue = RESULT_INPUT_GRACE_MS
    fire('2')
    expect(onReplay).not.toHaveBeenCalled()
    expect(newOnKifuYaml).not.toHaveBeenCalled()
    fire('1')
    expect(newOnKifuYaml).toHaveBeenCalledTimes(1)
    expect(onKifuYaml).not.toHaveBeenCalled()
    unsub()
    s.destroy()
  })

  it('棋譜 行の pointertap で onKifuYaml が呼ばれる', () => {
    const stubPointerEvent = {} as FederatedPointerEvent
    const onKifuYaml = vi.fn()
    const onReplay = vi.fn()
    const s = new ResultScene({
      kind: 'gameover',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      onKifuYaml,
      onReplay,
      now: fakeNow,
    })
    const rows = internalsOf(s).kifuRows
    expect(rows.map(r => r.action)).toEqual(['yaml', 'replay'])
    nowValue = RESULT_INPUT_GRACE_MS
    rows[0].node.emit('pointertap', stubPointerEvent)
    expect(onKifuYaml).toHaveBeenCalledTimes(1)
    expect(onReplay).not.toHaveBeenCalled()
    s.destroy()
  })

  it('リプレイ行の pointertap で onReplay が呼ばれる', () => {
    const stubPointerEvent = {} as FederatedPointerEvent
    const onKifuYaml = vi.fn()
    const onReplay = vi.fn()
    const s = new ResultScene({
      kind: 'gameover',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      onKifuYaml,
      onReplay,
      now: fakeNow,
    })
    const rows = internalsOf(s).kifuRows
    expect(rows.map(r => r.action)).toEqual(['yaml', 'replay'])
    nowValue = RESULT_INPUT_GRACE_MS
    rows[1].node.emit('pointertap', stubPointerEvent)
    expect(onReplay).toHaveBeenCalledTimes(1)
    expect(onKifuYaml).not.toHaveBeenCalled()
    s.destroy()
  })

  it('setKifuActions で差し替えた後の棋譜行 pointertap は新しいコールバックを呼ぶ', () => {
    const stubPointerEvent = {} as FederatedPointerEvent
    const oldOnKifuYaml = vi.fn()
    const oldOnReplay = vi.fn()
    const s = new ResultScene({
      kind: 'win',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      onKifuYaml: oldOnKifuYaml,
      onReplay: oldOnReplay,
      now: fakeNow,
    })
    const newOnKifuYaml = vi.fn()
    const newOnReplay = vi.fn()
    s.setKifuActions({ onKifuYaml: newOnKifuYaml, onReplay: newOnReplay })
    const rows = internalsOf(s).kifuRows
    nowValue = RESULT_INPUT_GRACE_MS
    rows[0].node.emit('pointertap', stubPointerEvent)
    expect(newOnKifuYaml).toHaveBeenCalledTimes(1)
    expect(oldOnKifuYaml).not.toHaveBeenCalled()
    rows[1].node.emit('pointertap', stubPointerEvent)
    expect(newOnReplay).toHaveBeenCalledTimes(1)
    expect(oldOnReplay).not.toHaveBeenCalled()
    s.destroy()
  })

  it('入力猶予期間内の棋譜行 pointertap ではコールバックは呼ばれない', () => {
    const stubPointerEvent = {} as FederatedPointerEvent
    const onKifuYaml = vi.fn()
    const onReplay = vi.fn()
    const s = new ResultScene({
      kind: 'gameover',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      onKifuYaml,
      onReplay,
      now: fakeNow,
    })
    const rows = internalsOf(s).kifuRows
    nowValue = RESULT_INPUT_GRACE_MS - 1
    rows[0].node.emit('pointertap', stubPointerEvent)
    rows[1].node.emit('pointertap', stubPointerEvent)
    expect(onKifuYaml).not.toHaveBeenCalled()
    expect(onReplay).not.toHaveBeenCalled()
    s.destroy()
  })
})

describe('ResultScene の detailText (Issue #169)', () => {
  function collectAllTexts(root: unknown): string[] {
    const out: string[] = []
    const walk = (obj: unknown): void => {
      const o = obj as { text?: unknown; children?: unknown[] }
      if (typeof o.text === 'string') out.push(o.text)
      for (const c of o.children ?? []) walk(c)
    }
    walk(root)
    return out
  }

  it('P169-RS-01: detailText フィールドは Issue #228 レビュー修正で ResultSceneOptions から削除済み (型レベルで不在を固定) — 表示は情報ブロック (TIME/SCORE/MOVES) のみで、複合行の文言はどこにも現れず、行文字列に "/" は無い', () => {
    // 型ピンの固定: detailText が ResultSceneOptions に戻ると
    // この代入が型検査 (tsc) で落ちる。
    type DetailTextAbsent = 'detailText' extends keyof ResultSceneOptions
      ? never
      : true
    const detailTextAbsent: DetailTextAbsent = true
    expect(detailTextAbsent).toBe(true)
    const s = new ResultScene({
      kind: 'timeAttack',
      score: 9999,
      elapsedMs: 61001,
      onRestart: () => {},
      onTitle: () => {},
    })
    try {
      // 表示は score / elapsedMs から導かれる統合ブロックのまま。
      expect(s.info.getRowStrings()).toEqual([['1:01.001', '009999', '']])
      // 旧複合行の文言は子孫 Text のどこにも現れない。
      expect(collectAllTexts(s)).not.toContain('3 手 / SCORE: 1200')
      // 情報ブロックの行文字列に "/" 複合表記は無い。
      for (const rows of s.info.getRowStrings()) {
        for (const value of rows) {
          expect(value).not.toContain('/')
        }
      }
    } finally {
      s.destroy()
    }
  })
})

describe('ResultScene の手数表示 (Issue #176)', () => {
  const scenes: ResultScene[] = []
  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
  })

  function build(opts: {
    kind: ResultKind
    score?: number
    elapsedMs?: number
    moves?: number
  }): ResultScene {
    const s = new ResultScene({
      ...opts,
      onRestart: () => {},
      onTitle: () => {},
    })
    scenes.push(s)
    return s
  }

  function allTexts(s: ResultScene): string[] {
    const out: string[] = []
    const walk = (obj: unknown): void => {
      const o = obj as { text?: unknown; children?: unknown[] }
      if (typeof o.text === 'string') out.push(o.text)
      for (const c of o.children ?? []) walk(c)
    }
    walk(s)
    return out
  }

  // Issue #228: 手数は情報ブロックの MOVES 行 (3 桁 0 埋め) に分離され、
  // SCORE / TIME と "/" で複合されない。
  it('M176-RS-01: gameover + score + moves は情報ブロック [TIME 空, SCORE 1234, MOVES 007]', () => {
    const s = build({ kind: 'gameover', score: 1234, moves: 7 })
    expect(s.info.getRowStrings()).toEqual([['', '001234', '007']])
  })

  it('M176-RS-02: timeAttack + elapsedMs + moves は [1:01.001, 空, 007] で SCORE: 複合表記は無い', () => {
    const s = build({ kind: 'timeAttack', elapsedMs: 61001, moves: 7 })
    expect(s.info.getRowStrings()).toEqual([['1:01.001', '', '007']])
    expect(allTexts(s).some(t => t.includes('SCORE:'))).toBe(false)
  })

  it('M176-RS-03: 主表示が無い win + moves だけなら MOVES 行だけに値が入る', () => {
    const s = build({ kind: 'win', moves: 5 })
    expect(s.info.getRowStrings()).toEqual([['', '', '005']])
  })

  it('M176-RS-04: moves 無しでは MOVES 行は空 (従来の主表示はそのまま)', () => {
    const g = build({ kind: 'gameover', score: 1234 })
    expect(g.info.getRowStrings()).toEqual([['', '001234', '']])
    const t = build({ kind: 'timeAttack', elapsedMs: 5000 })
    expect(t.info.getRowStrings()).toEqual([['0:05.000', '', '']])
  })

  it('M176-RS-05: moves のサニタイズ (0 はそのまま、負値・NaN は 0、小数は切り捨て)', () => {
    expect(
      build({ kind: 'gameover', score: 100, moves: 0 }).info.getRowStrings()[0]
    ).toEqual(['', '000100', '000'])
    expect(
      build({ kind: 'gameover', score: 100, moves: -3 }).info.getRowStrings()[0]
    ).toEqual(['', '000100', '000'])
    expect(
      build({
        kind: 'gameover',
        score: 100,
        moves: 7.9,
      }).info.getRowStrings()[0]
    ).toEqual(['', '000100', '007'])
    expect(
      build({
        kind: 'gameover',
        score: 100,
        moves: Number.NaN,
      }).info.getRowStrings()[0]
    ).toEqual(['', '000100', '000'])
  })

  it('M176-RS-06: moves prop は情報ブロックに反映され、旧複合行の文言は表示されない (detailText フィールドは削除済み)', () => {
    const s = build({
      kind: 'timeAttack',
      score: 9999,
      elapsedMs: 61001,
      moves: 3,
    })
    expect(s.info.getRowStrings()).toEqual([['1:01.001', '009999', '003']])
    expect(allTexts(s)).not.toContain('3 手 / SCORE: 1200')
  })
})

describe('ResultScene 見出しフォールバック (T208-F01, Issue #208)', () => {
  // 本ファイルは plates の実モジュールを使うが loadPlates を呼ばないため、
  // getResultHeadingTexture は全種別で null を返し、見出しは
  // 常に Text フォールバックになる。見出し文言そのものは TC-97-R-12 /
  // TA-02 が既に固定しているため、ここではスタイルと anchor の
  // 未固定分だけを全 kind (timeAttack 含む) で固定する。
  interface FallbackInternals {
    headline: Text
  }
  const internals = (s: ResultScene): FallbackInternals =>
    s as unknown as FallbackInternals

  const scenes: ResultScene[] = []
  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
  })

  it('T208-F01: 全 kind (timeAttack 含む) で見出しは Text で、旧文言・fontSize 48・fontWeight 700・fill UI_TEXT_PRIMARY・anchor (0.5, 0.5)', () => {
    const cases: [ResultKind, string][] = [
      ['cleared', 'クリア'],
      ['gameover', 'ゲームオーバー'],
      ['win', 'あなたの勝ち'],
      ['lose', 'あなたの負け'],
      ['timeAttack', 'クリア'],
    ]
    for (const [kind, expected] of cases) {
      const s = new ResultScene({
        kind,
        onRestart: () => {},
        onTitle: () => {},
      })
      scenes.push(s)
      const headline = internals(s).headline
      expect(headline, kind).toBeInstanceOf(Text)
      expect(headline.text, kind).toBe(expected)
      expect(headline.style.fontSize, kind).toBe(48)
      expect(headline.style.fontWeight, kind).toBe('700')
      expect(headline.style.fill, kind).toBe(UI_TEXT_PRIMARY)
      expect(headline.anchor.x, kind).toBe(0.5)
      expect(headline.anchor.y, kind).toBe(0.5)
    }
  })
})

// ----------------------------------------------------------------------
// Issue #197: 猶予期間中は操作行 / 棋譜行を無効表示 (薄く) にし、
// 猶予明けに update() が通常表示へ 1 回だけ切り替える。
// Issue #226: 観測点は Text の alpha / cursor / style と isInputActive
// で、枠の再描画は無い (Graphics は廃止)。静止時 alpha の選択そのものは
// 純粋関数 `resultRowTextAlpha` を TC-226-R-10 が固定する。
// ----------------------------------------------------------------------

describe('ResultScene 入力猶予期間の見た目 (Issue #197)', () => {
  interface RawRow {
    kind: string
    node: import('pixi.js').Container
    text: Text | null
    isKifu: boolean
  }
  interface RowView {
    action: string
    key: string
    node: import('pixi.js').Container
    text: Text | null
  }
  interface ButtonInternals {
    rows: RawRow[]
    actionRows: RowView[]
    kifuRows: RowView[]
  }
  // Issue #228: 行は単一の rows 配列。alpha / cursor はノード側にある。
  const internals = (s: ResultScene): ButtonInternals => {
    const raw = (s as unknown as { rows: RawRow[] }).rows
    const view = (r: RawRow): RowView => ({
      action: r.kind,
      key: r.kind,
      node: r.node,
      text: r.text,
    })
    return {
      rows: raw,
      actionRows: raw.filter(r => !r.isKifu).map(view),
      kifuRows: raw.filter(r => r.isKifu).map(view),
    }
  }

  // 棋譜行の通常時 alpha (ResultScene の KIFU_ROW_ALPHA)。
  const KIFU_ACTIVE_ALPHA = 0.85

  let t = 0
  const scenes: ResultScene[] = []
  const cleanups: (() => void)[] = []

  const stubPointerEvent = {} as FederatedPointerEvent

  /** 右下スタックの操作行ノードを返す (#83 ブロックと同じ)。Issue #235
   * で「タイトルへ」はスタックを離れたため、残るのは retry のみ。 */
  function actionRowNodes(s: ResultScene): import('pixi.js').Container[] {
    return internals(s).actionRows.map(r => r.node)
  }

  /** 左上「タイトルへ」(BackButton、Issue #235) のラベルへ pointertap を送る。 */
  function tapTitleBack(s: ResultScene): void {
    const label = s.titleBackButton.children.find(c => c instanceof Text)
    if (!label) throw new Error('タイトルへ のラベル Text が見つからない')
    label.emit('pointertap', stubPointerEvent)
  }

  function buttonLabelAlphas(s: ResultScene): number[] {
    return internals(s).actionRows.map(r => r.node.alpha)
  }

  /** 全行 (操作行 + 棋譜行) の {alpha, cursor} スナップショット。 */
  function allRowStates(s: ResultScene): { alpha: number; cursor: string }[] {
    const ints = internals(s)
    return [...ints.actionRows, ...ints.kifuRows].map(r => ({
      alpha: r.node.alpha,
      cursor: r.node.cursor as string,
    }))
  }

  interface BuiltScene {
    s: ResultScene
    onRestart: ReturnType<typeof vi.fn>
    onTitle: ReturnType<typeof vi.fn>
    playSfx: ReturnType<typeof vi.fn>
    onKifuYaml: ReturnType<typeof vi.fn>
    onReplay: ReturnType<typeof vi.fn>
  }

  function build(opts: { withKifu?: boolean } = {}): BuiltScene {
    const built: BuiltScene = {
      s: undefined as unknown as ResultScene,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      playSfx: vi.fn(),
      onKifuYaml: vi.fn(),
      onReplay: vi.fn(),
    }
    const soundManager = {
      playSfx: built.playSfx,
    } as unknown as SoundManager
    built.s = new ResultScene({
      kind: 'gameover',
      onRestart: built.onRestart,
      onTitle: built.onTitle,
      soundManager,
      now: () => t,
      ...(opts.withKifu
        ? {
            onKifuYaml: built.onKifuYaml,
            onReplay: built.onReplay,
          }
        : {}),
    })
    scenes.push(built.s)
    return built
  }

  /** キーボードを attach し、cleanup を登録する (棋譜キー 1/2 用)。 */
  function attachKeyboard(s: ResultScene): KeyboardManager {
    const kb = new KeyboardManager()
    kb.attach(window)
    const unsub = s.attachInputs(kb)
    cleanups.push(() => {
      unsub()
      kb.detach()
    })
    return kb
  }

  function fireKey(key: string): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    )
  }

  beforeEach(() => {
    t = 0
  })

  afterEach(() => {
    for (const fn of cleanups.splice(0)) fn()
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
    vi.restoreAllMocks()
  })

  it('QA197-R01: 表示直後 (t=0、update 前) は isInputActive=false で操作行が無効 alpha 0.35・cursor default、左上「タイトルへ」も alpha 0.35・無効、pointertap はどちらも無発火・ui-select 無し (再現ペア)', () => {
    const { s, onRestart, onTitle, playSfx } = build()
    // update() を呼ばない構築直後の見た目が「押せそう」ではなく無効表示。
    expect(s.isInputActive).toBe(false)
    expect(buttonLabelAlphas(s)).toEqual([RESULT_DISABLED_TEXT_ALPHA])
    const [restartRow] = actionRowNodes(s)
    // カーソルも無効表示に合わせ、生成時点では 'default' (Issue #197)。
    expect(restartRow.cursor).toBe('default')
    // 左上「タイトルへ」(Issue #235): BackButton は生成時点で無効
    // (isEnabled=false) で、減光は操作行と同じ alpha 0.35。
    expect(s.titleBackButton.alpha).toBe(RESULT_DISABLED_TEXT_ALPHA)
    expect(s.titleBackButton.isEnabled).toBe(false)
    restartRow.emit('pointertap', stubPointerEvent)
    tapTitleBack(s)
    expect(onRestart).not.toHaveBeenCalled()
    expect(onTitle).not.toHaveBeenCalled()
    expect(playSfx).not.toHaveBeenCalledWith('ui-select')
  })

  it('QA197-R02: 猶予明け最初の update() でだけ全行の {alpha, cursor} が反転し、以後の update() では同一のまま (flip は 1 回だけ)', () => {
    const { s, onRestart, onTitle, playSfx } = build({ withKifu: true })
    // 構築直後: 全行が無効表示。
    expect(allRowStates(s)).toEqual([
      { alpha: 0.35, cursor: 'default' },
      { alpha: 0.35, cursor: 'default' },
      { alpha: 0.35, cursor: 'default' },
    ])
    t = RESULT_INPUT_GRACE_MS
    s.update()
    expect(s.isInputActive).toBe(true)
    const flipped = [
      { alpha: 1.0, cursor: 'pointer' },
      { alpha: 0.85, cursor: 'pointer' },
      { alpha: 0.85, cursor: 'pointer' },
    ]
    expect(allRowStates(s)).toEqual(flipped)
    // 追加の update() (同時刻・さらに後) では二度と変わらない。
    s.update()
    t = 5000
    s.update()
    expect(allRowStates(s)).toEqual(flipped)
    expect(s.isInputActive).toBe(true)
    expect(onRestart).not.toHaveBeenCalled()
    expect(onTitle).not.toHaveBeenCalled()
    expect(playSfx).not.toHaveBeenCalled()
  })

  it('QA197-R03: 猶予明け + update() 1 回で、タイトルへ (左上 BackButton) / もう一度の初回タップがそのまま発火する (2 回目タップ不要)', () => {
    const { s, onRestart, onTitle, playSfx } = build()
    t = RESULT_INPUT_GRACE_MS
    s.update()
    const [restartRow] = actionRowNodes(s)
    tapTitleBack(s)
    expect(onTitle).toHaveBeenCalledTimes(1)
    expect(playSfx).toHaveBeenCalledWith('ui-select')
    restartRow.emit('pointertap', stubPointerEvent)
    expect(onRestart).toHaveBeenCalledTimes(1)
    expect(playSfx).toHaveBeenCalledTimes(2)
  })

  it('QA197-R04: update() は不活性 (a) 猶予内では何も反転させず後のタップも落ちる (b) 入力なしの反復でも何も発火しない', () => {
    // (a) t=999 の update() は無効表示のまま (alpha 0.35 / cursor default)。
    const a = build()
    t = RESULT_INPUT_GRACE_MS - 1
    a.s.update()
    expect(a.s.isInputActive).toBe(false)
    expect(buttonLabelAlphas(a.s)).toEqual([RESULT_DISABLED_TEXT_ALPHA])
    expect(actionRowNodes(a.s).map(r => r.cursor)).toEqual(['default'])
    const [aRestartRow] = actionRowNodes(a.s)
    aRestartRow.emit('pointertap', stubPointerEvent)
    expect(a.onRestart).not.toHaveBeenCalled()
    expect(a.playSfx).not.toHaveBeenCalledWith('ui-select')

    // (b) 別シーンで時刻だけ大きく進めて update() を繰り返しても、
    // コールバックも ui-select も一切起きない (自動遷移なし)。
    t = 0
    const b = build()
    t = 60000
    b.s.update()
    b.s.update()
    b.s.update()
    expect(b.onRestart).not.toHaveBeenCalled()
    expect(b.onTitle).not.toHaveBeenCalled()
    expect(b.playSfx).not.toHaveBeenCalled()
  })

  it('QA197-R05: hover は猶予中は無効表示 (スタイル不変・alpha 0.35) を維持し、反転後の fresh な pointerover で hover スタイル + alpha 1 になり、pointerout で戻る', () => {
    const { s, onRestart, onTitle } = build()
    const [restartRow] = actionRowNodes(s)
    const restartText = internals(s).actionRows[0].text
    const baseStyle = restartText?.style
    t = RESULT_INPUT_GRACE_MS - 1
    expect(() => {
      restartRow.emit('pointerover', stubPointerEvent)
    }).not.toThrow()
    // 猶予中: スタイル同一・alpha 0.35 のまま。
    expect(s.isInputActive).toBe(false)
    expect(restartText?.style).toBe(baseStyle)
    expect(restartRow.alpha).toBe(RESULT_DISABLED_TEXT_ALPHA)
    expect(onRestart).not.toHaveBeenCalled()
    expect(onTitle).not.toHaveBeenCalled()
    restartRow.emit('pointerout', stubPointerEvent)
    expect(restartText?.style).toBe(baseStyle)
    expect(restartRow.alpha).toBe(0.35)

    // 反転後の fresh な pointerover では hover スタイル + alpha 1。
    t = RESULT_INPUT_GRACE_MS
    s.update()
    restartRow.emit('pointerover', stubPointerEvent)
    expect(restartText?.style).not.toBe(baseStyle)
    expect(restartRow.alpha).toBe(1)
    // pointerout で base スタイル + alpha resultRowTextAlpha(true, false) = 1.0。
    restartRow.emit('pointerout', stubPointerEvent)
    expect(restartText?.style).toBe(baseStyle)
    expect(restartRow.alpha).toBe(1.0)
  })

  it('QA197-R06: 棋譜行は猶予中 alpha=無効値で入力 (タップ・キー 1/2) を受けず、update() の反転で全行が通常 alpha になりタップが効く', () => {
    const { s, onKifuYaml, onReplay } = build({
      withKifu: true,
    })
    attachKeyboard(s)
    const rows = internals(s).kifuRows
    // 棋譜行は YAML / リプレイの 2 行 (Issue #195 で Markdown 書き出しは廃止)。
    expect(rows.map(r => r.action)).toEqual(['yaml', 'replay'])
    // t=0: 全行が無効表示。
    expect(rows.map(r => r.node.alpha)).toEqual([
      RESULT_DISABLED_TEXT_ALPHA,
      RESULT_DISABLED_TEXT_ALPHA,
    ])
    // カーソルも無効表示に合わせ、生成時点では全行 'default' (Issue #197)。
    expect(rows.map(r => r.node.cursor)).toEqual(['default', 'default'])
    // 猶予中の棋譜入力ピンは既存ケースに無い欠落 (ボタン / 通常キーのみ
    // QA83 が固定)。行タップとキー 1/2 の両経路とも発火しない。
    t = RESULT_INPUT_GRACE_MS - 1
    for (const row of rows) row.node.emit('pointertap', stubPointerEvent)
    fireKey('1')
    fireKey('2')
    expect(onKifuYaml).not.toHaveBeenCalled()
    expect(onReplay).not.toHaveBeenCalled()

    // 反転は同じ update() で全行まとめて通常 alpha へ。
    t = RESULT_INPUT_GRACE_MS
    s.update()
    expect(rows.map(r => r.node.alpha)).toEqual([
      KIFU_ACTIVE_ALPHA,
      KIFU_ACTIVE_ALPHA,
    ])
    // 反転でカーソルも全行 'pointer' へ切り替わる (Issue #197)。
    expect(rows.map(r => r.node.cursor)).toEqual(['pointer', 'pointer'])
    // 反転後の行タップはその行のコールバックだけを 1 回呼ぶ。
    rows[1].node.emit('pointertap', stubPointerEvent)
    expect(onReplay).toHaveBeenCalledTimes(1)
    expect(onKifuYaml).not.toHaveBeenCalled()
  })

  it('QA197-R07: setKifuActions で後付けした行は生成時点の表示状態で生まれる (猶予中は無効 alpha、反転後は通常 alpha)', () => {
    // シーン A の話を完結させてからシーン B を始める。
    // シーン A: 猶予中に後付け → 無効 alpha で生まれ、反転で通常 alpha。
    t = 0
    const a = build()
    const aYaml = vi.fn()
    const aReplay = vi.fn()
    a.s.setKifuActions({ onKifuYaml: aYaml, onReplay: aReplay })
    const aRows = internals(a.s).kifuRows
    expect(aRows.map(r => r.action)).toEqual(['yaml', 'replay'])
    expect(aRows.map(r => r.node.alpha)).toEqual([
      RESULT_DISABLED_TEXT_ALPHA,
      RESULT_DISABLED_TEXT_ALPHA,
    ])
    expect(aRows.map(r => r.node.cursor)).toEqual(['default', 'default'])
    t = RESULT_INPUT_GRACE_MS
    a.s.update()
    expect(aRows.map(r => r.node.alpha)).toEqual([
      KIFU_ACTIVE_ALPHA,
      KIFU_ACTIVE_ALPHA,
    ])
    expect(aRows.map(r => r.node.cursor)).toEqual(['pointer', 'pointer'])

    // シーン B: 先に反転させてから後付け → 最初から通常 alpha。
    t = 0
    const b = build()
    t = RESULT_INPUT_GRACE_MS
    b.s.update()
    expect(b.s.isInputActive).toBe(true)
    const bYaml = vi.fn()
    b.s.setKifuActions({ onKifuYaml: bYaml })
    const bRows = internals(b.s).kifuRows
    expect(bRows.map(r => r.node.alpha)).toEqual([KIFU_ACTIVE_ALPHA])
    expect(bRows.map(r => r.node.cursor)).toEqual(['pointer'])
  })

  it('QA197-R08: applyLayout は Text の alpha / cursor で読む表示状態を保存する (猶予中の再配置では無効のまま新しい中心へ、反転後の再配置では有効のまま)', () => {
    const { s } = build({ withKifu: true })
    t = 500
    s.applyLayout('portrait')
    expect(s.isInputActive).toBe(false)
    // 猶予中: 全行 alpha 0.35 / cursor 'default'、中心は portrait n=3。
    expect(allRowStates(s)).toEqual([
      { alpha: 0.35, cursor: 'default' },
      { alpha: 0.35, cursor: 'default' },
      { alpha: 0.35, cursor: 'default' },
    ])
    const ints = internals(s)
    expect([...ints.actionRows, ...ints.kifuRows].map(r => r.node.y)).toEqual([
      187, 249, 311,
    ])
    t = RESULT_INPUT_GRACE_MS
    s.update()
    s.applyLayout('landscape')
    expect(s.isInputActive).toBe(true)
    // 反転後: 操作行 1.0 / 棋譜行 0.85 / 全行 'pointer' のまま。
    expect(allRowStates(s)).toEqual([
      { alpha: 1.0, cursor: 'pointer' },
      { alpha: 0.85, cursor: 'pointer' },
      { alpha: 0.85, cursor: 'pointer' },
    ])
    expect([...ints.actionRows, ...ints.kifuRows].map(r => r.node.y)).toEqual([
      147, 207, 267,
    ])
  })

  it('TC-226-R-10: resultRowTextAlpha は (inputActive × isKifuRow) の 4 組合せで静止時 alpha を固定する', () => {
    expect(resultRowTextAlpha(false, false)).toBe(0.35)
    expect(resultRowTextAlpha(false, true)).toBe(0.35)
    expect(resultRowTextAlpha(true, false)).toBe(1.0)
    expect(resultRowTextAlpha(true, true)).toBe(0.85)
    expect(resultRowTextAlpha(false, false)).toBe(RESULT_DISABLED_TEXT_ALPHA)
    expect(resultRowTextAlpha(true, true)).toBe(KIFU_ROW_ALPHA)
  })
})

describe('ResultScene の共有クリック可能スタイル (Issue #198)', () => {
  function expectClickable(style: TextStyle, fontSize: number, hover = false) {
    expect(style.fontFamily).toBe(CLICKABLE_FONT_FAMILY)
    expect(style.fontSize).toBe(fontSize)
    expect(style.fontWeight).toBe('700')
    expect(style.fill).toBe(CLICKABLE_FILL)
    expect(style.letterSpacing).toBe(0)
    const s = style.dropShadow as {
      color: unknown
      alpha: number
      blur: number
      angle: number
      distance: number
    } | null
    expect(s).not.toBeNull()
    expect(s?.color).toBe(0xa5e8fa)
    expect(s?.alpha).toBe(hover ? 0.95 : 0.6)
    expect(s?.blur).toBeCloseTo(fontSize * (hover ? 2 : 1) * (14 / 128), 5)
    expect(s?.angle).toBe(0)
    expect(s?.distance).toBe(0)
  }

  interface RawRow {
    kind: string
    node: import('pixi.js').Container
    text: Text | null
    isKifu: boolean
  }
  interface RowView {
    node: import('pixi.js').Container
    text: Text | null
  }
  interface Result198Internals {
    actionRows: RowView[]
    kifuRows: RowView[]
  }
  // Issue #228: スタイルはフォールバック文字、alpha はノードが持つ。
  const internals = (s: ResultScene): Result198Internals => {
    const raw = (s as unknown as { rows: RawRow[] }).rows
    const view = (r: RawRow): RowView => ({ node: r.node, text: r.text })
    return {
      actionRows: raw.filter(r => !r.isKifu).map(view),
      kifuRows: raw.filter(r => r.isKifu).map(view),
    }
  }

  let nowValue = 0
  const fakeNow = (): number => nowValue
  const scenes: ResultScene[] = []

  beforeEach(() => {
    nowValue = RESULT_INPUT_GRACE_MS
  })

  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
  })

  function build(
    opts: {
      onKifuYaml?: () => void
      onReplay?: () => void
    } = {}
  ): ResultScene {
    const s = new ResultScene({
      kind: 'gameover',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      now: fakeNow,
      ...opts,
    })
    scenes.push(s)
    return s
  }

  // Issue #197 以降、棋譜行は猶予中は無効表示 (alpha 0.35) で作られ、
  // hover のグロー強化 (Issue #198) も入力が有効なときだけ効く。
  // 以下の棋譜行テストは、時刻を猶予の外まで進めて update() で
  // 入力を有効化してから観測する。
  function activate(s: ResultScene): void {
    nowValue = RESULT_INPUT_GRACE_MS * 2
    s.update()
  }

  it('TC-198-R-01: 操作行 (もう一度) のテキストは通常時に共有クリック可能スタイル (OPERABLE_FONT_SIZE_PX)', () => {
    const s = build()
    const rows = internals(s).actionRows
    expect(rows).toHaveLength(1)
    for (const r of rows) {
      expectClickable(r.text?.style as TextStyle, OPERABLE_FONT_SIZE_PX)
    }
  })

  it('TC-198-R-02: 操作行 Text の hover で hover スタイル + alpha 1 になり、pointerout で通常時 (base + alpha 1.0) に戻る', () => {
    const s = build()
    activate(s)
    for (const entry of internals(s).actionRows) {
      entry.node.emit('pointerover', {} as FederatedPointerEvent)
      expectClickable(
        entry.text?.style as TextStyle,
        OPERABLE_FONT_SIZE_PX,
        true
      )
      expect(entry.node.alpha).toBe(1)
      entry.node.emit('pointerout', {} as FederatedPointerEvent)
      expectClickable(entry.text?.style as TextStyle, OPERABLE_FONT_SIZE_PX)
      expect(entry.node.alpha).toBe(1.0)
    }
  })

  it('TC-198-R-03: 棋譜行は全行が共有クリック可能スタイル (OPERABLE_FONT_SIZE_PX) で通常時 alpha 0.85', () => {
    const s = build({
      onKifuYaml: vi.fn(),
      onReplay: vi.fn(),
    })
    activate(s)
    const rows = internals(s).kifuRows
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expectClickable(row.text?.style as TextStyle, OPERABLE_FONT_SIZE_PX)
      expect(row.node.alpha).toBe(0.85)
    }
  })

  it('TC-198-R-04: 棋譜行の hover で hover スタイルと alpha 1 になり、pointerout で戻り、他行は不変', () => {
    const s = build({
      onKifuYaml: vi.fn(),
      onReplay: vi.fn(),
    })
    activate(s)
    const rows = internals(s).kifuRows
    const first = rows[0]
    const second = rows[1]
    const secondStyle = second.text?.style
    first.node.emit('pointerover', {} as FederatedPointerEvent)
    expectClickable(first.text?.style as TextStyle, OPERABLE_FONT_SIZE_PX, true)
    expect(first.node.alpha).toBe(1)
    expect(second.text?.style).toBe(secondStyle)
    expect(second.node.alpha).toBe(0.85)
    expectClickable(second.text?.style as TextStyle, OPERABLE_FONT_SIZE_PX)
    first.node.emit('pointerout', {} as FederatedPointerEvent)
    expectClickable(first.text?.style as TextStyle, OPERABLE_FONT_SIZE_PX)
    expect(first.node.alpha).toBe(0.85)
    expect(second.text?.style).toBe(secondStyle)
    expect(second.node.alpha).toBe(0.85)
  })
})

describe('ResultScene のローカライズ (Issue #203)', () => {
  interface RawRow {
    kind: string
    node: import('pixi.js').Container
    text: Text | null
    isKifu: boolean
  }
  interface RowView {
    action: string
    node: import('pixi.js').Container
    text: Text | null
  }
  interface Result203Internals {
    headline: Text
    actionRows: RowView[]
    kifuRows: RowView[]
  }
  const internals = (s: ResultScene): Result203Internals => {
    const raw = (s as unknown as { rows: RawRow[] }).rows
    const view = (r: RawRow): RowView => ({
      action: r.kind,
      node: r.node,
      text: r.text,
    })
    return {
      headline: (s as unknown as { headline: Text }).headline,
      actionRows: raw.filter(r => !r.isKifu).map(view),
      kifuRows: raw.filter(r => r.isKifu).map(view),
    }
  }

  const scenes: ResultScene[] = []

  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
    localStorage.clear()
  })

  function buildEn(opts: {
    kind: ResultKind
    score?: number
    moves?: number
    onKifuYaml?: () => void
    onReplay?: () => void
  }): ResultScene {
    localStorage.setItem('amanuma:lang', 'en')
    const s = new ResultScene({
      ...opts,
      onRestart: () => {},
      onTitle: () => {},
    })
    scenes.push(s)
    return s
  }

  it('T203-R-01: en では見出しが kind ごとに英語になる', () => {
    const cases: [ResultKind, string][] = [
      ['cleared', 'CLEAR'],
      ['timeAttack', 'CLEAR'],
      ['gameover', 'GAME OVER'],
      ['win', 'YOU WIN'],
      ['lose', 'YOU LOSE'],
    ]
    for (const [kind, expected] of cases) {
      const s = buildEn({ kind })
      expect(internals(s).headline.text).toBe(expected)
    }
  })

  it('T203-R-02: en では操作行が RETRY になり、左上「タイトルへ」は BACK TO TITLE になる (注記サフィックスなし、言語で配置は変わらない)', () => {
    const s = buildEn({ kind: 'cleared' })
    expect(internals(s).actionRows.map(b => b.text?.text)).toEqual(['RETRY'])
    // 「タイトルへ」は左上の BackButton (Issue #235) が担う。
    expect(s.titleBackButton.label).toBe('BACK TO TITLE')
    // 言語が変わっても操作行の配置 (右端・中心) は ja と同じ。
    expect(internals(s).actionRows.map(b => b.node.x)).toEqual([392])
    expect(internals(s).actionRows.map(b => b.node.y)).toEqual([267])
  })

  it('M272-R-01: en でも全操作行 (n=3) の右端は landscape 392 / portrait 202 でフォールバック文字 anchor.x=1 (Issue #272 独立検証で追加: 従来 EN は landscape・n=1 のみ固定だった)', () => {
    const s = buildEn({
      kind: 'gameover',
      onKifuYaml: () => {},
      onReplay: () => {},
    })
    const ints = internals(s)
    const allRows = [...ints.actionRows, ...ints.kifuRows]
    expect(allRows.map(r => r.text?.text)).toEqual([
      'RETRY',
      'KIFU',
      'REPLAY PLAYBACK',
    ])
    for (const r of allRows) {
      expect(r.node.x).toBe(392)
      expect(r.text?.anchor.x).toBe(1)
    }
    expect(allRows.map(r => r.node.y)).toEqual([147, 207, 267])
    s.applyLayout('portrait')
    for (const r of allRows) {
      expect(r.node.x).toBe(202)
      expect(r.text?.anchor.x).toBe(1)
    }
    expect(allRows.map(r => r.node.y)).toEqual([187, 249, 311])
  })

  it('T203-R-03: en でも情報ブロックは [TIME, SCORE, MOVES] の分離行で、ラベルは英語のまま (Issue #228)', () => {
    const s = buildEn({ kind: 'gameover', score: 1234, moves: 7 })
    expect(s.info.getRowStrings()).toEqual([['', '001234', '007']])
    const movesOnly = buildEn({ kind: 'win', moves: 7 })
    expect(movesOnly.info.getRowStrings()).toEqual([['', '', '007']])
  })

  it('T203-R-04: en では棋譜行が英語になり、setKifuActions で後付けした行も英語になる', () => {
    const s = buildEn({
      kind: 'gameover',
      onKifuYaml: () => {},
      onReplay: () => {},
    })
    expect(internals(s).kifuRows.map(r => r.text?.text)).toEqual([
      'KIFU',
      'REPLAY PLAYBACK',
    ])

    const late = buildEn({ kind: 'win' })
    expect(internals(late).kifuRows).toEqual([])
    late.setKifuActions({
      onKifuYaml: () => {},
      onReplay: () => {},
    })
    expect(internals(late).kifuRows.map(r => r.text?.text)).toEqual([
      'KIFU',
      'REPLAY PLAYBACK',
    ])
  })

  it('T203-R-05: 言語は構築時に確定する — ja 構築後の setLanguage ではその個体は ja のまま、新規構築だけが en になる', () => {
    const ja = new ResultScene({
      kind: 'cleared',
      onRestart: () => {},
      onTitle: () => {},
    })
    scenes.push(ja)
    expect(internals(ja).headline.text).toBe('クリア')

    setLanguage('en')
    // 既存の個体は構築時の言語のまま (ライブ切替はしない設計)。
    expect(internals(ja).headline.text).toBe('クリア')
    expect(internals(ja).actionRows.map(b => b.text?.text)).toEqual([
      'もう一度',
    ])
    // 例外: 左上「タイトルへ」は BackButton 自身が言語変更を購読する
    // ため、その場で英語へ追随する (Issue #235)。
    expect(ja.titleBackButton.label).toBe('BACK TO TITLE')

    const en = new ResultScene({
      kind: 'cleared',
      onRestart: () => {},
      onTitle: () => {},
    })
    scenes.push(en)
    expect(internals(en).headline.text).toBe('CLEAR')
  })
})

// 観点 E26: ResultScene にキー注記が無いこと (Issue #199)
// ----------------------------------------------------------------------

describe('ResultScene のキー注記なし (Issue #199, 観点 E)', () => {
  interface E26Internals {
    kifuRows: { action: string; text: Text | null }[]
    actionRows: { text: Text | null }[]
  }
  const e26Internals = (s: ResultScene): E26Internals => {
    const raw = (
      s as unknown as {
        rows: { kind: string; text: Text | null; isKifu: boolean }[]
      }
    ).rows
    return {
      kifuRows: raw
        .filter(r => r.isKifu)
        .map(r => ({ action: r.kind, text: r.text })),
      actionRows: raw.filter(r => !r.isKifu).map(r => ({ text: r.text })),
    }
  }

  function collectAllTexts(root: unknown): Text[] {
    const out: Text[] = []
    const walk = (obj: unknown): void => {
      const o = obj as { text?: unknown; children?: unknown[] }
      if (typeof o.text === 'string') out.push(obj as Text)
      for (const c of o.children ?? []) walk(c)
    }
    walk(root)
    return out
  }

  it('E26: 棋譜コールバック全供給でも全子孫 Text に (R)/(Esc)/[n] 注記が無く、棋譜行とボタンのラベルが正確', () => {
    const s = new ResultScene({
      kind: 'gameover',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      onKifuYaml: vi.fn(),
      onReplay: vi.fn(),
    })
    try {
      const texts = collectAllTexts(s)
      expect(texts.length).toBeGreaterThan(0)
      for (const t of texts) {
        expect(t.text).not.toMatch(/\(R\)|\(Esc\)|\[1\]|\[2\]|\[3\]/)
      }
      const ints = e26Internals(s)
      expect(ints.kifuRows.map(r => r.text?.text)).toEqual([
        '棋譜',
        'リプレイ再生',
      ])
      expect(ints.actionRows.map(b => b.text?.text)).toEqual(['もう一度'])
      // 「タイトルへ」は左上の BackButton のラベルとして存在する。
      expect(s.titleBackButton.label).toBe('タイトルへ')
    } finally {
      s.destroy()
    }
  })
})

describe('ResultScene 棋譜グループの右下配置 (Issue #224)', () => {
  interface RowView {
    action: string
    key: string
    node: import('pixi.js').Container
    text: Text | null
  }
  interface Result224Internals {
    actionRows: RowView[]
    kifuRows: RowView[]
  }
  const rInts = (s: ResultScene): Result224Internals => {
    const raw = (
      s as unknown as {
        rows: {
          kind: string
          node: import('pixi.js').Container
          text: Text | null
          isKifu: boolean
        }[]
      }
    ).rows
    const view = (r: (typeof raw)[number]): RowView => ({
      action: r.kind,
      key: r.kind,
      node: r.node,
      text: r.text,
    })
    return {
      actionRows: raw.filter(r => !r.isKifu).map(view),
      kifuRows: raw.filter(r => r.isKifu).map(view),
    }
  }

  const scenes: ResultScene[] = []
  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
  })

  function buildResult(
    opts: Partial<{
      onKifuYaml: () => void
      onReplay: () => void
    }> = {}
  ): ResultScene {
    const s = new ResultScene({
      kind: 'gameover',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      now: () => 0,
      ...opts,
    })
    scenes.push(s)
    return s
  }

  it('P224-R-21: 棋譜 1 行 (YAMLのみ / リプレイのみ) でも最下行の下端は行数によらず viewH/2−28 で、先頭操作行中心は L207 / P249', () => {
    for (const opts of [{ onKifuYaml: vi.fn() }, { onReplay: vi.fn() }]) {
      const s = buildResult(opts)
      const ints = rInts(s)
      expect(ints.kifuRows).toHaveLength(1)
      // n=2: 先頭操作行の中心は L 207 / P 249。
      expect(ints.actionRows[0].node.y).toBe(207)
      // 最下行 (棋譜行) の下端 = 中心 + ピッチ/2 (30) = 297 で不変。
      expect(ints.kifuRows[0].node.y + 30).toBe(297)
      expect(ints.kifuRows[0].node.y + 30).toBe(650 / 2 - 28)
      s.applyLayout('portrait')
      expect(ints.actionRows[0].node.y).toBe(249)
      expect(ints.kifuRows[0].node.y + 31).toBe(342)
      expect(ints.kifuRows[0].node.y + 31).toBe(740 / 2 - 28)
    }
  })

  it('P224-R-22: setKifuActions の後付け直後に全行が n=3 位置へ再配置され、全行 node.x=rowsRightX・フォールバック文字 anchor.x=1 になる', () => {
    const s = buildResult()
    const ints = rInts(s)
    expect(ints.kifuRows).toHaveLength(0)
    expect(ints.actionRows.map(b => b.node.y)).toEqual([267])
    expect(ints.actionRows.map(b => b.node.x)).toEqual([392])
    s.setKifuActions({ onKifuYaml: vi.fn(), onReplay: vi.fn() })
    const ints2 = rInts(s)
    expect(ints2.kifuRows).toHaveLength(2)
    for (const row of ints2.kifuRows) {
      expect(row.node.x).toBe(392)
      expect(row.text?.anchor.x).toBe(1)
    }
    for (const row of ints.actionRows) {
      expect(row.node.x).toBe(392)
      expect(row.text?.anchor.x).toBe(1)
    }
    const allRows = [...ints2.actionRows, ...ints2.kifuRows]
    expect(allRows.map(r => r.node.y)).toEqual([147, 207, 267])
    s.applyLayout('portrait')
    for (const row of allRows) {
      expect(row.node.x).toBe(202)
    }
    expect(allRows.map(r => r.node.y)).toEqual([187, 249, 311])
  })

  it('N226-R-23: 全行の node.x は 392 (landscape) / 202 (portrait) でフォールバック文字 anchor.x=1、判定矩形の右端ローカル 0 が rowsRightX に一致し左端は x−520', () => {
    const s = buildResult({
      onKifuYaml: vi.fn(),
      onReplay: vi.fn(),
    })
    const ints = rInts(s)
    const allRows = [...ints.actionRows, ...ints.kifuRows]
    expect(allRows).toHaveLength(3)
    for (const r of allRows) {
      expect(r.node.x).toBe(392)
      expect(r.text?.anchor.x).toBe(1)
      const hit = r.node.hitArea as Rectangle
      // 右端ローカル x = 0 → グローバル右端 = node.x = rowsRightX。
      expect(hit.x + hit.width).toBe(0)
      expect(r.node.x + hit.x + hit.width).toBe(392)
      // 左端 = x − 520 = −128。
      expect(r.node.x + hit.x).toBe(-128)
    }
    s.applyLayout('portrait')
    for (const r of allRows) {
      expect(r.node.x).toBe(202)
      expect(r.text?.anchor.x).toBe(1)
      const hit = r.node.hitArea as Rectangle
      expect(hit.x + hit.width).toBe(0)
      expect(r.node.x + hit.x).toBe(-318)
    }
  })
})

// ----------------------------------------------------------------------
// Issue #226 の新規ピン: 枠なし文字行の縦スタック (右寄せ・均一ピッチ)
// ----------------------------------------------------------------------

describe('ResultScene 操作行の見た目統一 (Issue #226 新規ピン)', () => {
  interface RowEntry {
    kind: string
    node: import('pixi.js').Container
    text: Text | null
    isKifu: boolean
  }
  const nInts = (s: ResultScene): { rows: RowEntry[] } =>
    s as unknown as { rows: RowEntry[] }

  let t = 0
  const scenes: ResultScene[] = []
  const stubPointerEvent = {} as FederatedPointerEvent

  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
  })

  function build226(
    opts: {
      onKifuYaml?: () => void
      onReplay?: () => void
    } = {}
  ): ResultScene {
    const s = new ResultScene({
      kind: 'gameover',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      now: () => t,
      ...opts,
    })
    scenes.push(s)
    return s
  }

  function allRows(s: ResultScene): RowEntry[] {
    return nInts(s).rows
  }

  function collectDescendants(root: unknown): unknown[] {
    const out: unknown[] = []
    const walk = (obj: unknown): void => {
      out.push(obj)
      const children = (obj as { children?: unknown[] }).children ?? []
      for (const c of children) walk(c)
    }
    walk(root)
    return out
  }

  beforeEach(() => {
    t = 0
  })

  it('N226-R-01: 行ノードの子孫に Graphics は一切無く、シーン直下の Graphics は下線 1 つだけ (棋譜あり/なし × 両モード)', () => {
    for (const opts of [{}, { onKifuYaml: vi.fn(), onReplay: vi.fn() }]) {
      const s = build226(opts)
      for (const mode of ['landscape', 'portrait'] as const) {
        s.applyLayout(mode)
        for (const row of allRows(s)) {
          const descendants = collectDescendants(row.node)
          expect(descendants.filter(c => c instanceof Graphics).length).toBe(0)
        }
        expect(s.children.filter(c => c instanceof Graphics).length).toBe(1)
      }
    }
  })

  it('N226-R-02: n=1/2/3 × 両モードで全行が右寄せ (node.x=392/202、フォールバック文字 anchor (1, 0.5)) で、旧中心 282 は現れない', () => {
    const cases: { opts: object; n: number }[] = [
      { opts: {}, n: 1 },
      { opts: { onKifuYaml: vi.fn() }, n: 2 },
      { opts: { onKifuYaml: vi.fn(), onReplay: vi.fn() }, n: 3 },
    ]
    for (const { opts, n } of cases) {
      const s = build226(opts)
      const rows = allRows(s)
      expect(rows).toHaveLength(n)
      for (const row of rows) {
        expect(row.node.x).toBe(392)
        expect(row.node.x).not.toBe(282)
        expect(row.text?.anchor.x).toBe(1)
        expect(row.text?.anchor.y).toBe(0.5)
      }
      s.applyLayout('portrait')
      for (const row of rows) {
        expect(row.node.x).toBe(202)
        expect(row.node.x).not.toBe(282)
        expect(row.text?.anchor.x).toBe(1)
        expect(row.text?.anchor.y).toBe(0.5)
      }
    }
  })

  it('N226-R-03: n=3 は両モードとも均一ピッチ (60 L / 62 P) で順序 もう一度→棋譜→リプレイ、n=2 では棋譜 1 行が index 1 でもう一度からのピッチ 60', () => {
    const s = build226({ onKifuYaml: vi.fn(), onReplay: vi.fn() })
    const pitches = { landscape: 60, portrait: 62 } as const
    for (const mode of ['landscape', 'portrait'] as const) {
      s.applyLayout(mode)
      const rows = allRows(s)
      expect(rows.map(r => r.text?.text)).toEqual([
        'もう一度',
        '棋譜',
        'リプレイ再生',
      ])
      expect(rows.map(r => r.kind)).toEqual(['retry', 'yaml', 'replay'])
      for (let i = 1; i < rows.length; i++) {
        expect(rows[i].node.y - rows[i - 1].node.y).toBe(pitches[mode])
        expect(rows[i].node.y).toBeGreaterThan(rows[i - 1].node.y)
      }
    }
    const s2 = build226({ onKifuYaml: vi.fn() })
    const rows2 = allRows(s2)
    expect(rows2).toHaveLength(2)
    expect(rows2[1].text?.text).toBe('棋譜')
    expect(rows2[1].node.y - rows2[0].node.y).toBe(60)
  })

  it('N226-R-04: 最下行の下端は n=1/2/3 で不変 (中心+ピッチ/2 = 297 L / 342 P)、n=3 の先頭中心は 147 L / 187 P、n=1 は 267 L / 311 P', () => {
    const cases: { opts: object; n: number }[] = [
      { opts: {}, n: 1 },
      { opts: { onKifuYaml: vi.fn() }, n: 2 },
      { opts: { onKifuYaml: vi.fn(), onReplay: vi.fn() }, n: 3 },
    ]
    for (const { opts } of cases) {
      const s = build226(opts)
      let rows = allRows(s)
      expect(rows[rows.length - 1].node.y + 30).toBe(297)
      s.applyLayout('portrait')
      rows = allRows(s)
      expect(rows[rows.length - 1].node.y + 31).toBe(342)
    }
    const s3 = build226({ onKifuYaml: vi.fn(), onReplay: vi.fn() })
    expect(allRows(s3)[0].node.y).toBe(147)
    s3.applyLayout('portrait')
    expect(allRows(s3)[0].node.y).toBe(187)
    const s1 = build226()
    expect(allRows(s1)[0].node.y).toBe(267)
    s1.applyLayout('portrait')
    expect(allRows(s1)[0].node.y).toBe(311)
  })

  it('N226-R-06: 全行の hitArea は Rectangle(−520, −30, 520, 60) で、隣接行は重なり・隙間なくタイルし、eventMode は static', () => {
    const s = build226({ onKifuYaml: vi.fn(), onReplay: vi.fn() })
    const rows = allRows(s)
    for (const row of rows) {
      expect(row.node.hitArea).toEqual(new Rectangle(-520, -30, 520, 60))
      expect(row.node.eventMode).toBe('static')
    }
    for (let i = 1; i < rows.length; i++) {
      // 上の行の下端 = 下の行の上端 (タイル状に接する)。
      expect(rows[i - 1].node.y + 30).toBe(rows[i].node.y - 30)
    }
  })

  it('N226-R-07: 猶予中は操作行・棋譜行とも pointerover/out でフォールバック文字のスタイル同一・ノード alpha 0.35・cursor default のまま', () => {
    const s = build226({ onKifuYaml: vi.fn(), onReplay: vi.fn() })
    t = RESULT_INPUT_GRACE_MS - 1
    for (const row of allRows(s)) {
      const baseStyle = row.text?.style
      row.node.emit('pointerover', stubPointerEvent)
      expect(row.text?.style).toBe(baseStyle)
      expect(row.node.alpha).toBe(0.35)
      expect(row.node.cursor).toBe('default')
      row.node.emit('pointerout', stubPointerEvent)
      expect(row.text?.style).toBe(baseStyle)
      expect(row.node.alpha).toBe(0.35)
      expect(row.node.cursor).toBe('default')
    }
  })

  it('N226-R-08: 有効時の hover は操作行 over→hover スタイル+ノード alpha 1 / out→base+1.0、棋譜行 over→hover+alpha 1 / out→base+0.85 で、他行は不変', () => {
    const s = build226({ onKifuYaml: vi.fn(), onReplay: vi.fn() })
    t = RESULT_INPUT_GRACE_MS
    s.update()
    const rows = allRows(s)
    const [restartRow, yamlRow, replayRow] = rows
    const replayBase = replayRow.text?.style
    // 操作行 (もう一度)。
    const restartBase = restartRow.text?.style
    restartRow.node.emit('pointerover', stubPointerEvent)
    expect(restartRow.text?.style).not.toBe(restartBase)
    expect(restartRow.node.alpha).toBe(1)
    expect(replayRow.text?.style).toBe(replayBase)
    expect(replayRow.node.alpha).toBe(0.85)
    restartRow.node.emit('pointerout', stubPointerEvent)
    expect(restartRow.text?.style).toBe(restartBase)
    expect(restartRow.node.alpha).toBe(1.0)
    // 棋譜行 (YAML)。
    const yamlBase = yamlRow.text?.style
    yamlRow.node.emit('pointerover', stubPointerEvent)
    expect(yamlRow.text?.style).not.toBe(yamlBase)
    expect(yamlRow.node.alpha).toBe(1)
    expect(replayRow.text?.style).toBe(replayBase)
    yamlRow.node.emit('pointerout', stubPointerEvent)
    expect(yamlRow.text?.style).toBe(yamlBase)
    expect(yamlRow.node.alpha).toBe(0.85)
  })

  it('N226-R-24: 猶予中に乗せたままのポインタは反転時に hover 表示になり、乗っていない行は通常表示になる (アクション行・棋譜行で均一)', () => {
    const s = build226({ onKifuYaml: vi.fn(), onReplay: vi.fn() })
    const [restartRow, yamlRow, replayRow] = allRows(s)
    const restartBase = restartRow.text?.style
    const replayBase = replayRow.text?.style
    const yamlBase = yamlRow.text?.style
    // 猶予中: pointerover しても見た目は無効表示のまま (スタイル同一・
    // alpha 0.35)。ただし hover 状態は保持される。
    t = RESULT_INPUT_GRACE_MS - 1
    restartRow.node.emit('pointerover', stubPointerEvent)
    yamlRow.node.emit('pointerover', stubPointerEvent)
    expect(restartRow.text?.style).toBe(restartBase)
    expect(restartRow.node.alpha).toBe(0.35)
    expect(yamlRow.text?.style).toBe(yamlBase)
    expect(yamlRow.node.alpha).toBe(0.35)
    // 反転: 乗ったままの行は hover スタイル + alpha 1、他の行は
    // base スタイル + 静止時 alpha (操作行 1.0 / 棋譜行 0.85)。
    t = RESULT_INPUT_GRACE_MS
    s.update()
    expect(restartRow.text?.style).not.toBe(restartBase)
    expect(restartRow.node.alpha).toBe(1)
    expect(restartRow.node.cursor).toBe('pointer')
    expect(yamlRow.text?.style).not.toBe(yamlBase)
    expect(yamlRow.node.alpha).toBe(1)
    expect(replayRow.text?.style).toBe(replayBase)
    expect(replayRow.node.alpha).toBe(0.85)
    // 反転後の pointerout は現状態どおり base + 静止時 alpha へ戻る。
    restartRow.node.emit('pointerout', stubPointerEvent)
    expect(restartRow.text?.style).toBe(restartBase)
    expect(restartRow.node.alpha).toBe(1.0)
    yamlRow.node.emit('pointerout', stubPointerEvent)
    expect(yamlRow.text?.style).toBe(yamlBase)
    expect(yamlRow.node.alpha).toBe(0.85)
  })

  it('N226-R-09: setKifuActions の後付けは追加の applyLayout なしで全行を n=3 中心へ置き、棋譜行は判定・アンカー・猶予状態を共有する', () => {
    // 猶予中に後付け: n=1 中心 → n=3 中心、棋譜行は 0.35 / 'default'。
    const s = build226()
    expect(allRows(s).map(r => r.node.y)).toEqual([267])
    s.setKifuActions({ onKifuYaml: vi.fn(), onReplay: vi.fn() })
    const rows = allRows(s)
    expect(rows.map(r => r.node.y)).toEqual([147, 207, 267])
    const kifuRows = rows.filter(r => r.isKifu)
    for (const row of kifuRows) {
      expect(row.node.hitArea).toEqual(new Rectangle(-520, -30, 520, 60))
      expect(row.text?.anchor.x).toBe(1)
      expect(row.text?.anchor.y).toBe(0.5)
      expect(row.node.alpha).toBe(0.35)
      expect(row.node.cursor).toBe('default')
    }
    // 反転後は棋譜行も 0.85 / 'pointer'。
    t = RESULT_INPUT_GRACE_MS
    s.update()
    for (const row of kifuRows) {
      expect(row.node.alpha).toBe(0.85)
      expect(row.node.cursor).toBe('pointer')
    }
    // 反転後に後付けした行は最初から 0.85 / 'pointer' で n=3 中心。
    t = 0
    const late = build226()
    t = RESULT_INPUT_GRACE_MS
    late.update()
    late.setKifuActions({ onKifuYaml: vi.fn(), onReplay: vi.fn() })
    const lateRows = allRows(late)
    expect(lateRows.map(r => r.node.y)).toEqual([147, 207, 267])
    for (const row of lateRows.filter(r => r.isKifu)) {
      expect(row.node.alpha).toBe(0.85)
      expect(row.node.cursor).toBe('pointer')
    }
  })

  it('N226-R-10: RESULT_DISABLED_TEXT_ALPHA = 0.35 と KIFU_ROW_ALPHA = 0.85 が export されている', () => {
    expect(RESULT_DISABLED_TEXT_ALPHA).toBe(0.35)
    expect(KIFU_ROW_ALPHA).toBe(0.85)
  })
})

// ----------------------------------------------------------------------
// Issue #235: 「タイトルへ」は戻りナビゲーション級として左上へ
// ----------------------------------------------------------------------

describe('ResultScene の左上「タイトルへ」(Issue #235)', () => {
  let t = 0
  const scenes: ResultScene[] = []
  const stubPointerEvent = {} as FederatedPointerEvent

  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
  })

  function build235(
    opts: {
      onKifuYaml?: () => void
      onReplay?: () => void
      soundManager?: SoundManager
    } = {}
  ): {
    s: ResultScene
    onRestart: ReturnType<typeof vi.fn>
    onTitle: ReturnType<typeof vi.fn>
  } {
    const onRestart = vi.fn()
    const onTitle = vi.fn()
    const s = new ResultScene({
      kind: 'gameover',
      score: 10,
      onRestart,
      onTitle,
      now: () => t,
      onKifuYaml: opts.onKifuYaml,
      onReplay: opts.onReplay,
      soundManager: opts.soundManager,
    })
    scenes.push(s)
    return { s, onRestart, onTitle }
  }

  function titleLabel(s: ResultScene): Text {
    const label = s.titleBackButton.children.find(c => c instanceof Text)
    if (!label) throw new Error('タイトルへ のラベル Text が見つからない')
    return label as Text
  }

  function rowKinds(s: ResultScene): string[] {
    return (s as unknown as { rows: { kind: string }[] }).rows.map(r => r.kind)
  }

  it('R235-RS-01: 右下スタックは [retry, yaml, replay] の順で、「タイトルへ」行はスタックに含まれない', () => {
    const { s } = build235({ onKifuYaml: vi.fn(), onReplay: vi.fn() })
    expect(rowKinds(s)).toEqual(['retry', 'yaml', 'replay'])
    // タイトルへは行ではなく、シーンの titleBackButton として存在する。
    expect(s.titleBackButton).toBeDefined()
    expect(s.children).toContain(s.titleBackButton)
  })

  it('R235-RS-02: titleBackButton は backNavPosition (左上) に置かれ、BackButton 級 (20px・判定 190×46) でラベルは「タイトルへ」', () => {
    const { s } = build235()
    // landscape (800×650): 左上隅から 8px。
    expect(backNavPosition(800, 650)).toEqual({ x: -392, y: -317 })
    expect(s.titleBackButton.x).toBe(backNavPosition(800, 650).x)
    expect(s.titleBackButton.y).toBe(backNavPosition(800, 650).y)
    expect(s.titleBackButton.label).toBe('タイトルへ')
    const label = titleLabel(s)
    // BackButton 級 = 20px (右下スタックの OPERABLE 50px ではない)。
    expect(label.style.fontSize).toBe(20)
    expect(label.style.fontSize).not.toBe(OPERABLE_FONT_SIZE_PX)
    // 判定は「タイトルへ」用 (幅 190 = TITLE_HIT_WIDTH_PX、高さ 46)。
    expect(label.hitArea).toEqual(new Rectangle(0, -23, 190, 46))
    // portrait (420×740) でも左上へ追随する。
    s.applyLayout('portrait')
    expect(backNavPosition(420, 740)).toEqual({ x: -202, y: -362 })
    expect(s.titleBackButton.x).toBe(backNavPosition(420, 740).x)
    expect(s.titleBackButton.y).toBe(backNavPosition(420, 740).y)
  })

  it('R235-RS-03: 猶予中はタップしても発火せず alpha 0.35・無効のまま、update() の反転で alpha 1・有効になりタップで onTitle + ui-select が発火する', () => {
    t = 0
    const playSfx = vi.fn()
    const soundManager = { playSfx } as unknown as SoundManager
    const { s, onTitle } = build235({ soundManager })
    // 猶予中 (999ms): 無効・減光、タップは落ちる。
    t = RESULT_INPUT_GRACE_MS - 1
    expect(s.titleBackButton.isEnabled).toBe(false)
    expect(s.titleBackButton.alpha).toBe(RESULT_DISABLED_TEXT_ALPHA)
    expect(titleLabel(s).cursor).toBe('default')
    titleLabel(s).emit('pointertap', stubPointerEvent)
    expect(onTitle).not.toHaveBeenCalled()
    expect(playSfx).not.toHaveBeenCalled()
    // 反転: alpha は通常表示 (アクション行と同じ 1.0) へ戻り有効化する。
    t = RESULT_INPUT_GRACE_MS
    s.update()
    expect(s.titleBackButton.isEnabled).toBe(true)
    expect(s.titleBackButton.alpha).toBe(1)
    expect(titleLabel(s).cursor).toBe('pointer')
    titleLabel(s).emit('pointertap', stubPointerEvent)
    expect(onTitle).toHaveBeenCalledTimes(1)
    expect(playSfx).toHaveBeenCalledWith('ui-select')
  })
})

// ----------------------------------------------------------------------
// Issue #280: リプレイ行 (EN × portrait) の表示幅キャップの純粋関数ピン。
// 発動セルは (kind=replay, language=en, mode=portrait, 高さ基準の
// 表示幅が上限 404 超) の 1 セルだけ。他は全て従来式
// menuImageHeight / texHeight。
// ----------------------------------------------------------------------

describe('ResultScene のリプレイ行幅キャップ純粋関数 (Issue #280)', () => {
  it('T280-P01: resultReplayEnPortraitMaxDisplayWidthPx(420) は 404 (420 − マージン 8×2)', () => {
    expect(resultReplayEnPortraitMaxDisplayWidthPx(420)).toBe(404)
  })

  it('T280-P02: resultReplayEnPortraitMaxDisplayWidthPx(800) は 784 (landscape では mode ゲートで未使用の「導出だけのピン」)', () => {
    // landscape では resultRowImageScale の mode ゲートにより本関数の
    // 値は使われない。ここは導出式そのもの (800 − 8×2) のピンに留める。
    expect(resultReplayEnPortraitMaxDisplayWidthPx(800)).toBe(784)
  })

  it('T280-P03: 発動セル (replay, en, portrait, 実寸 1257×195, 高さ 84, 幅 420) は 404/1257 にキャップされる', () => {
    expect(
      resultRowImageScale('replay', 'en', 'portrait', 1257, 195, 84, 420)
    ).toBeCloseTo(404 / 1257, 12)
  })

  it('T280-P04: mode 違い (replay, en, landscape) は従来式 88/195 のまま', () => {
    expect(
      resultRowImageScale('replay', 'en', 'landscape', 1257, 195, 88, 800)
    ).toBeCloseTo(88 / 195, 12)
  })

  it('T280-P05: language 違い (replay, ja, portrait, 実寸 864×218) は従来式 84/218 のまま', () => {
    expect(
      resultRowImageScale('replay', 'ja', 'portrait', 864, 218, 84, 420)
    ).toBeCloseTo(84 / 218, 12)
  })

  it('T280-P06: kind 違い (retry, en, portrait) は幅広テクスチャ (2000×200) でも従来式 84/200 のまま縮めない', () => {
    expect(
      resultRowImageScale('retry', 'en', 'portrait', 2000, 200, 84, 420)
    ).toBeCloseTo(84 / 200, 12)
  })

  it("T280-P07: kind 違い (yaml, en, portrait) は幅広テクスチャ (2000×200) でも従来式 84/200 のまま (kind 名は 'yaml' であり 'kifu' は isKifu フラグ側の概念)", () => {
    expect(
      resultRowImageScale('yaml', 'en', 'portrait', 2000, 200, 84, 420)
    ).toBeCloseTo(84 / 200, 12)
  })

  it('T280-P08: 発動条件内 (replay, en, portrait, 540×200) でも表示幅 226.8 が上限以下なら従来式 84/200 のまま縮めない', () => {
    const scale = resultRowImageScale(
      'replay',
      'en',
      'portrait',
      540,
      200,
      84,
      420
    )
    expect(scale).toBeCloseTo(84 / 200, 12)
    expect(540 * scale).toBeCloseTo(226.8, 8)
    expect(540 * scale).toBeLessThanOrEqual(404)
  })

  it('T280-P09: 境界−1 (replay, en, portrait, 403×84, 高さ 84) は等倍 1 のまま', () => {
    expect(
      resultRowImageScale('replay', 'en', 'portrait', 403, 84, 84, 420)
    ).toBe(1)
  })

  it('T280-P10: 境界ちょうど (replay, en, portrait, 404×84, 高さ 84) は等号では縮めず等倍 1 で、表示幅換算は 404', () => {
    const scale = resultRowImageScale(
      'replay',
      'en',
      'portrait',
      404,
      84,
      84,
      420
    )
    expect(scale).toBe(1)
    expect(404 * scale).toBe(404)
  })

  it('T280-P11: 境界+1 (replay, en, portrait, 405×84, 高さ 84) は 404/405 にキャップされる', () => {
    expect(
      resultRowImageScale('replay', 'en', 'portrait', 405, 84, 84, 420)
    ).toBeCloseTo(404 / 405, 12)
  })

  it('T280-P12: 実寸系の境界−1側 (replay, en, portrait, 937×195) は従来式 84/195 のまま (texH=195 では等号点 937.857… が整数にならない)', () => {
    // 高さ基準の表示幅が 404 に一致する texW は 404 × 195/84 =
    // 937.857… で整数ではないため、整数 texW の境界は 937 (従来式側) と
    // 938 (キャップ側) の間に落ちる。
    expect(
      resultRowImageScale('replay', 'en', 'portrait', 937, 195, 84, 420)
    ).toBeCloseTo(84 / 195, 12)
  })

  it('T280-P13: 実寸系の境界+側 (replay, en, portrait, 938×195) は 404/938 にキャップされる', () => {
    expect(
      resultRowImageScale('replay', 'en', 'portrait', 938, 195, 84, 420)
    ).toBeCloseTo(404 / 938, 12)
  })

  it('T280-P14: 代表セル (retry, ja, landscape, 2000×200) と (yaml, ja, portrait, 2000×200) はいずれも従来式のまま', () => {
    expect(
      resultRowImageScale('retry', 'ja', 'landscape', 2000, 200, 88, 800)
    ).toBeCloseTo(88 / 200, 12)
    expect(
      resultRowImageScale('yaml', 'ja', 'portrait', 2000, 200, 84, 420)
    ).toBeCloseTo(84 / 200, 12)
  })

  it('T280-P15: mode ゲート検出 (replay, en, landscape, 2000×195) は従来式 88/195 のまま (モードゲートが壊れると落ちる)', () => {
    // 高さ基準の表示幅は 2000 × 88/195 ≈ 902.6 で、landscape の導出上限
    // 784 を超える。mode ゲート (mode !== 'portrait') が壊れてキャップが
    // landscape にも効くと 784/2000 ≈ 0.392 になり、この期待値と
    // 食い違って落ちる (P04 は実寸テクスチャでは上限に対して非拘束で
    // ゲートを検出できないため、この幅広テクスチャで検出する)。
    expect(
      resultRowImageScale('replay', 'en', 'landscape', 2000, 195, 88, 800)
    ).toBeCloseTo(88 / 195, 12)
  })
})

describe('ResultScene の BEST UPDATED! マーカー (Issue #45)', () => {
  const scenes: ResultScene[] = []

  // マーカー有りの構築には Canvas 2D の最小スタブが要る:
  // ResultScene.applyLayout はマーカー Text の height を読んで配置する。
  // その計測は f150cb0 以降 try/catch で守られており、計測できない
  // 環境では例外で構築が落ちることはなく、名目高さ
  // (BEST_UPDATED_FONT_SIZE_PX) へ倒れる (TitleScene の BEST ラベル
  // 幅計測と同じ防御)。ここでは実測経路の方を決定的に検証するため、
  // 計測だけが成立する最小限の 2D コンテキストを差し、配置の検証
  // そのものに集中する。
  beforeEach(() => {
    ;(globalThis as Record<string, unknown>).CanvasRenderingContext2D = class {}
    const ctx = {
      font: '',
      measureText: (t: string) => ({
        width: t.length * 8,
        actualBoundingBoxAscent: 10,
        actualBoundingBoxDescent: 2,
        actualBoundingBoxLeft: 0,
        actualBoundingBoxRight: t.length * 8,
        fontBoundingBoxAscent: 11,
        fontBoundingBoxDescent: 3,
      }),
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() => ctx) as unknown as typeof HTMLCanvasElement.prototype.getContext
    )
  })

  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
    vi.restoreAllMocks()
    delete (globalThis as Record<string, unknown>).CanvasRenderingContext2D
  })

  function build(bestUpdated?: boolean): ResultScene {
    const s = new ResultScene({
      kind: 'gameover',
      score: 5000,
      onRestart: () => undefined,
      onTitle: () => undefined,
      ...(bestUpdated === undefined ? {} : { bestUpdated }),
    })
    scenes.push(s)
    return s
  }

  it('R45-01: bestUpdated: true のときだけマーカーが生成され、文言は BEST UPDATED!', () => {
    const s = build(true)
    const marker = s.bestUpdatedMarker
    expect(marker).not.toBeNull()
    expect(marker!.text).toBe('BEST UPDATED!')
    expect(s.children).toContain(marker)
  })

  it('R45-02: 既定 (bestUpdated 省略) と明示 false ではマーカーは無い', () => {
    expect(build().bestUpdatedMarker).toBeNull()
    expect(build(false).bestUpdatedMarker).toBeNull()
  })

  it('R45-03: マーカーは中央軸 (x = 0) で、情報ブロック最下行の下端の BEST_UPDATED_GAP_PX 下に置かれる', () => {
    const s = build(true)
    const marker = s.bestUpdatedMarker!
    const layout = resultLayout('landscape')
    expect(marker.x).toBe(0)
    expect(marker.y).toBe(
      layout.scoreY +
        RESULT_INFO_ROW_PITCH_PX * 2.5 +
        RESULT_INFO_GLYPH_HEIGHT_PX / 2 +
        BEST_UPDATED_GAP_PX +
        marker.height / 2
    )
  })

  it('R45-05: マーカーの y は landscape で絶対値 155 に固定される (導出ピン)', () => {
    const s = build(true)
    const marker = s.bestUpdatedMarker!
    // 手計算による導出 (実装と同じ式をなぞる循環ピンではなく絶対値)。
    // 高さは実測経路で決める: 本ブロックの Canvas スタブは
    // measureText が actualBoundingBoxAscent 10 / Descent 2 を返す
    // 決定的なスタブであり、マーカー高さは 10 + 2 = 12px に固定される
    // (名目高さ 13px のフォールバック経路は計測が成立する限り使われず、
    // スタブを差し替えない限りこの値は揺れないため、実測経路の方が
    // ここでは決定的である)。
    expect(marker.height).toBe(12)
    //   scoreY (landscape) = -40
    //   最下行の中心 = -40 + 62 (RESULT_INFO_ROW_PITCH_PX) × 2.5 = 115
    //   その下端 = 115 + 48 (RESULT_INFO_GLYPH_HEIGHT_PX) / 2 = 139
    //   マーカー中心 = 139 + 10 (BEST_UPDATED_GAP_PX) + 12 / 2 = 155
    expect(marker.x).toBe(0)
    expect(marker.y).toBe(155)
  })

  it('R45-06: マーカーの y は portrait で絶対値 55 に固定される (導出ピン、Issue #316 の scoreY 追従)', () => {
    const s = build(true)
    s.applyLayout('portrait')
    const marker = s.bestUpdatedMarker!
    // 高さは R45-05 と同じ実測経路 (本ブロックの Canvas スタブ) で 12px。
    expect(marker.height).toBe(12)
    //   scoreY (portrait) = -140 (Issue #316 で -180 から 40px 下げた)
    //   最下行の中心 = -140 + 62 (RESULT_INFO_ROW_PITCH_PX) × 2.5 = 15
    //   その下端 = 15 + 48 (RESULT_INFO_GLYPH_HEIGHT_PX) / 2 = 39
    //   マーカー中心 = 39 + 10 (BEST_UPDATED_GAP_PX) + 12 / 2 = 55
    // landscape の導出 (R45-05: 155) とは scoreY の差 (100) だけずれ、
    // 同じ式から出ることに矛盾しない。
    expect(marker.x).toBe(0)
    expect(marker.y).toBe(55)
  })

  it('R45-07: portrait ではマーカー下端が操作行スタック最上段 (n=3) の上端より上にある (非衝突、Issue #316)', () => {
    const s = build(true)
    s.applyLayout('portrait')
    const marker = s.bestUpdatedMarker!
    const layout = resultLayout('portrait')
    // 3 行スタックの最上行の上端 = 最上行中心 − 行ピッチ / 2。
    const stackTop = resultRowCenterY(layout, 0, 3) - layout.rowPitchPx / 2
    // 実値ピン: マーカー下端 = 55 + 12 / 2 = 61、
    // スタック最上段の上端 = (342 − 31 − 2×62) − 31 = 156。
    expect(marker.y + marker.height / 2).toBe(61)
    expect(stackTop).toBe(156)
    expect(marker.y + marker.height / 2).toBeLessThan(stackTop)
  })

  it('R45-04: マーカー有無で情報ブロックの行位置は一切変わらない (統一レイアウト不変のピン)', () => {
    const withMarker = build(true)
    const withoutMarker = build(false)
    const positions = (s: ResultScene): [number, number][] =>
      s.info.children.map(c => [c.x, c.y])
    expect(positions(withMarker)).toEqual(positions(withoutMarker))
    expect(withMarker.info.children.length).toBe(
      withoutMarker.info.children.length
    )
    // シーン直下の差分はマーカー 1 件だけ。
    expect(withMarker.children.length).toBe(withoutMarker.children.length + 1)
  })
})

describe('ResultScene テクスチャ全欠落フォールバック行の判定幅 (Issue #340)', () => {
  const scenes: ResultScene[] = []

  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
    localStorage.clear()
  })

  interface FallbackRow {
    kind: string
    node: import('pixi.js').Container
    sprite: unknown
    text: Text | null
    displayWidth: number
  }

  it('QA340-R09: テクスチャ全欠落のフォールバック行は applyLayout 両向きでも判定 520 のまま (代表 1 件)', () => {
    localStorage.clear()
    const scene = new ResultScene({
      kind: 'gameover',
      score: 10,
      onRestart: () => {},
      onTitle: () => {},
      onKifuYaml: () => {},
      onReplay: () => {},
    })
    scenes.push(scene)
    const rows = (scene as unknown as { rows: FallbackRow[] }).rows
    expect(rows.map(r => r.kind)).toEqual(['retry', 'yaml', 'replay'])
    // 前提: 全行がテキストフォールバック (sprite 無し、displayWidth 0)。
    for (const r of rows) {
      expect(r.sprite).toBeNull()
      expect(r.text).not.toBeNull()
      expect(r.displayWidth).toBe(0)
    }
    // landscape (構築時適用済み) → portrait → landscape の全段で下限固定。
    expect(rows[0].node.hitArea).toEqual(new Rectangle(-520, -30, 520, 60))
    scene.applyLayout('portrait')
    for (const r of rows) {
      expect(r.node.hitArea).toEqual(new Rectangle(-520, -31, 520, 62))
    }
    scene.applyLayout('landscape')
    for (const r of rows) {
      expect(r.node.hitArea).toEqual(new Rectangle(-520, -30, 520, 60))
    }
  })
})
