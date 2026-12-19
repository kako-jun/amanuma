/**
 * ReplayScene のテスト (Issue #168)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createInitialGameState, type GameState } from '../types/GameState'
import {
  HIGHLIGHT_BUTTON_BATTLE_MAX_DISPLAY_WIDTH_PX,
  HIGHLIGHT_BUTTON_MAX_DISPLAY_WIDTH_PX,
  KIFU_BUTTON_MAX_DISPLAY_WIDTH_PX,
  NEXT_BUTTON_MAX_DISPLAY_WIDTH_PX,
  PLAY_PAUSE_BUTTON_BATTLE_MAX_DISPLAY_WIDTH_PX,
  PLAY_PAUSE_BUTTON_MAX_DISPLAY_WIDTH_PX,
  PREV_BUTTON_MAX_DISPLAY_WIDTH_PX,
  REPLAY_STEP_INTERVAL_MS,
  VIDEO_BUTTON_MAX_DISPLAY_WIDTH_PX,
  ReplayScene,
  type ControlButton,
} from './ReplayScene'
import { NixieScoreDisplay } from './NixieScoreDisplay'
import { countSevens } from '../game/board'
import { setLanguage } from '../lib/language'

function stateWith(score: number): GameState {
  const s = createInitialGameState()
  s.score = score
  s.board[9][0] = 3
  return s
}

describe('ReplayScene', () => {
  it('ステップ前後移動と自動送りが動く', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    const initial = stateWith(0)
    const after1 = stateWith(70)
    const after2 = stateWith(140)
    scene.setReplay([initial], [[after1], [after2]])
    expect(scene.stepCount).toBe(3)
    expect(scene.currentStep).toBe(0)

    scene.stepForward()
    expect(scene.currentStep).toBe(1)
    scene.stepBack()
    expect(scene.currentStep).toBe(0)
    scene.stepBack()
    expect(scene.currentStep).toBe(0)

    // Issue #318: 手動ステップは自動ポーズを伴うため、自動送りの
    // 確認の前に再開しておく。
    expect(scene.isPaused).toBe(true)
    scene.togglePlayPause()
    // 自動送り: 間隔ぶん進めると 1 手進み、末尾で止まる。
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(1)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(2)
    scene.update(REPLAY_STEP_INTERVAL_MS * 3)
    expect(scene.currentStep).toBe(2)
    scene.destroy()
  })

  it('対戦 (2 盤面) でも構築できる', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay(
      [stateWith(0), stateWith(0)],
      [[stateWith(10), stateWith(20)]]
    )
    expect(scene.stepCount).toBe(2)
    scene.stepForward()
    expect(scene.currentStep).toBe(1)
    scene.destroy()
  })
})

// ----------------------------------------------------------------------
// 観点 #68〜#72: ReplayScene の詳細
// ----------------------------------------------------------------------

import type { KeyboardManager } from '../input/KeyboardManager'
import {
  Rectangle,
  Text,
  type Container,
  type FederatedPointerEvent,
  type TextStyle,
} from 'pixi.js'
import {
  CLICKABLE_FILL,
  CLICKABLE_FONT_FAMILY,
  OPERABLE_FONT_SIZE_PX,
} from './clickableStyle'
import { formatScoreDigits } from '../game/scoreDisplay'

interface ReplayInternals {
  boards: { getState(): unknown }[]
}

const internalsOf = (s: ReplayScene): ReplayInternals =>
  s as unknown as ReplayInternals

/** プレーンテキストのステップ表示が残っていないことの確認用。 */
const stepLabelOf = (s: ReplayScene): unknown =>
  (s as unknown as { stepLabel?: unknown }).stepLabel

/** onCommand を捕捉するだけのフェイク KeyboardManager。 */
function fakeKeyboard() {
  let handler: ((cmd: string) => void) | null = null
  const keyboard = {
    onCommand: (h: (cmd: string) => void) => {
      handler = h
      return () => {
        handler = null
      }
    },
  } as unknown as KeyboardManager
  return {
    keyboard,
    dispatch: (cmd: string) => handler?.(cmd),
    get subscribed() {
      return handler !== null
    },
  }
}

describe('ReplayScene の詳細 (#68〜#72)', () => {
  function threeStepScene(onExit = vi.fn()) {
    const scene = new ReplayScene({ onExit })
    scene.setReplay([stateWith(0)], [[stateWith(70)], [stateWith(140)]])
    return { scene, onExit }
  }

  it('#68: stepForward は末尾でクランプする', () => {
    const { scene } = threeStepScene()
    for (let i = 0; i < 5; i++) scene.stepForward()
    expect(scene.currentStep).toBe(scene.stepCount - 1)
    expect(scene.currentStep).toBe(2)
    scene.destroy()
  })

  it('#69: 自動送りの蓄積 (400+400ms で 1 手) と手動ステップでのリセット', () => {
    const { scene } = threeStepScene()
    scene.update(400)
    expect(scene.currentStep).toBe(0)
    scene.update(400)
    expect(scene.currentStep).toBe(1)
    // 手動で戻すと蓄積もリセットされる: 400ms では進まない。
    // Issue #318: 手動ステップは自動ポーズを伴うため、再開してから
    // 蓄積の確認をする (ポーズ中はそもそも進まない)。
    scene.stepBack()
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(true)
    scene.togglePlayPause()
    scene.update(400)
    expect(scene.currentStep).toBe(0)
    scene.update(400)
    expect(scene.currentStep).toBe(1)
    scene.destroy()
  })

  it('#70: setReplay 前の update は no-op で、2 回目の setReplay はステップ 0 に戻る', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    expect(scene.stepCount).toBe(0)
    scene.update(REPLAY_STEP_INTERVAL_MS * 2)
    expect(scene.currentStep).toBe(0)
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    scene.stepForward()
    expect(scene.currentStep).toBe(1)
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    expect(scene.currentStep).toBe(0)
    expect(scene.stepCount).toBe(2)
    scene.destroy()
  })

  it('#71: attachInputs のキー対応 (右/confirm 前進、左 後退、cancel 終了、その他無視、解除で停止)', () => {
    const { scene, onExit } = threeStepScene()
    const fake = fakeKeyboard()
    const unsub = scene.attachInputs(fake.keyboard)
    fake.dispatch('right')
    expect(scene.currentStep).toBe(1)
    fake.dispatch('confirm')
    expect(scene.currentStep).toBe(2)
    fake.dispatch('left')
    expect(scene.currentStep).toBe(1)
    // Issue #363: 'drop' は KeyboardCommand から撤去された。再生操作に
    // 無関係な実在コマンド (dropStart) が無視されることで固定する。
    fake.dispatch('dropStart')
    fake.dispatch('rotateRight')
    expect(scene.currentStep).toBe(1)
    expect(onExit).not.toHaveBeenCalled()
    fake.dispatch('cancel')
    expect(onExit).toHaveBeenCalledTimes(1)
    unsub()
    expect(fake.subscribed).toBe(false)
    fake.dispatch('right')
    expect(scene.currentStep).toBe(1)
    scene.destroy()
  })

  it("P187-RP-01: select4 (数字キー '4') は再生中は従来通り left と同じく 1 手戻る (Issue #187)", () => {
    const { scene, onExit } = threeStepScene()
    const fake = fakeKeyboard()
    const unsub = scene.attachInputs(fake.keyboard)
    fake.dispatch('right')
    fake.dispatch('right')
    expect(scene.currentStep).toBe(2)
    fake.dispatch('select4')
    expect(scene.currentStep).toBe(1)
    fake.dispatch('select4')
    expect(scene.currentStep).toBe(0)
    expect(onExit).not.toHaveBeenCalled()
    unsub()
    scene.destroy()
  })

  it('#72: ステップ表示はプレーンテキストではなくニキシー表示器が担い、手数・スコアがステップに追随する (Issue #228)', () => {
    const initial = stateWith(0)
    const after1 = stateWith(70)
    const after2 = stateWith(140)
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([initial], [[after1], [after2]])
    const internals = internalsOf(scene)
    // プレーンテキストのステップラベルは廃止された。
    expect(stepLabelOf(scene)).toBeUndefined()
    expect(internals.boards[0].getState()).toBe(initial)
    // 手数はライブ表示器と同じ N/M 形式でステップに追随する。
    expect(scene.getNixieMovesString()).toBe('0/2')
    expect(scene.getNixieScoreString()).toBe(formatScoreDigits(0))
    scene.stepForward()
    expect(scene.getNixieMovesString()).toBe('1/2')
    expect(scene.getNixieScoreString()).toBe(formatScoreDigits(70))
    expect(internals.boards[0].getState()).toBe(after1)
    scene.stepForward()
    expect(scene.getNixieMovesString()).toBe('2/2')
    expect(scene.getNixieScoreString()).toBe(formatScoreDigits(140))
    expect(internals.boards[0].getState()).toBe(after2)
    scene.stepBack()
    expect(scene.getNixieMovesString()).toBe('1/2')
    // Issue #318: 手動ステップで自動ポーズしているため再開する。
    scene.togglePlayPause()
    // 自動送りでも手数表示が追随し、末尾で止まる。
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.getNixieMovesString()).toBe('2/2')
    scene.update(REPLAY_STEP_INTERVAL_MS * 3)
    expect(scene.getNixieMovesString()).toBe('2/2')
    // どのステップでもステップラベル風のプレーンテキストは存在しない。
    for (const txt of collectTexts(scene)) {
      expect(txt.text).not.toMatch(/手目|初期局面|MOVE \d|START \(/)
    }
    scene.destroy()
  })

  it('#72: スナップショットが無いリプレイでは手数は上限なし形式 "000" になる', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([stateWith(0)], [])
    expect(scene.stepCount).toBe(1)
    expect(scene.getNixieMovesString()).toBe('000')
    scene.destroy()
  })

  it('#72: シングルのニキシー表示器はライブと同じアンカー・帯フィットの位置に置かれる', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    const display = (
      scene as unknown as {
        singleDisplay: { x: number; y: number; unitWidth: number } | null
      }
    ).singleDisplay
    expect(display).not.toBeNull()
    const layout = singleLayout('landscape', 5 * CELL_SIZE, 10 * CELL_SIZE)
    const anchor = scoreDisplayAnchor(VIEW_W, layout.boardX, layout.boardY)
    expect(display!.x).toBeCloseTo(
      layout.boardX - VIEW_W / 2 + anchor.x - display!.unitWidth,
      6
    )
    expect(display!.y).toBeCloseTo(layout.boardY - VIEW_H / 2 + anchor.y, 6)
    // QA317-02 (Issue #317): アンカー関数からの導出は同義反復になるため、
    // スロット右端がビュー右端に一致することを絶対値でも pin する
    // (display.x は中心原点座標なので VIEW_W/2 を足してビュー座標へ戻す)。
    // 芯右端はライブと同じユニット・同じアンカーのため N317 系
    // (layout.test.ts の N317-L-01 等) で代表させる。
    expect(display!.x + VIEW_W / 2 + display!.unitWidth).toBeCloseTo(VIEW_W, 6)
    scene.destroy()
  })

  it('#72: 対戦では各盤面へ対応プレイヤーのスナップショットが渡る', () => {
    const p1a = stateWith(0)
    const p2a = stateWith(0)
    const p1b = stateWith(10)
    const p2b = stateWith(20)
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([p1a, p2a], [[p1b, p2b]])
    scene.stepForward()
    const internals = internalsOf(scene)
    expect(internals.boards[0].getState()).toBe(p1b)
    expect(internals.boards[1].getState()).toBe(p2b)
    scene.destroy()
  })

  it('#72: 対戦リプレイでは両プレイヤーのニキシー手数・スコアがステップに追随し、表示器は battleNixieLayout の位置に置かれる (Issue #228)', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay(
      [stateWith(0), stateWith(5)],
      [[stateWith(10), stateWith(20)]]
    )
    expect(scene.getNixieMovesString(0)).toBe('0/1')
    expect(scene.getNixieMovesString(1)).toBe('0/1')
    expect(scene.getNixieScoreString(1)).toBe(formatScoreDigits(5))
    scene.stepForward()
    expect(scene.getNixieMovesString(0)).toBe('1/1')
    expect(scene.getNixieMovesString(1)).toBe('1/1')
    expect(scene.getNixieScoreString(0)).toBe(formatScoreDigits(10))
    expect(scene.getNixieScoreString(1)).toBe(formatScoreDigits(20))
    const ints = scene as unknown as {
      p1Display: { x: number; y: number } | null
      p2Display: { x: number; y: number } | null
      timeDisplay: { x: number; y: number } | null
    }
    const v = battleNixieLayout(5 * CELL_SIZE, 10 * CELL_SIZE)
    expect(ints.p1Display!.x).toBeCloseTo(v.p1Score.x - VIEW_W / 2, 6)
    expect(ints.p1Display!.y).toBeCloseTo(v.p1Score.y - VIEW_H / 2, 6)
    expect(ints.p2Display!.x).toBeCloseTo(v.p2Score.x - VIEW_W / 2, 6)
    expect(ints.timeDisplay!.x).toBeCloseTo(v.time.x - VIEW_W / 2, 6)
    expect(ints.timeDisplay!.y).toBeCloseTo(v.time.y - VIEW_H / 2, 6)
    scene.destroy()
  })

  it('N317R-R-01: バトルリプレイの表示器は新幾何の絶対値に置かれる (中心原点: p1 (-88, -290.2) / time (-87.6053, -317))', () => {
    // 既存 #72 は battleNixieLayout の戻り値との相対 pin のため、関数
    // ごと旧値へ戻る退行を検出できない。ここで絶対値を追加 pin する
    // (リプレイは基準スケール固定で上限補正は掛からない):
    // ビュー左上原点の (312, 34.8) / (312.3947, 8) から (-400, -325)。
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay(
      [stateWith(0), stateWith(5)],
      [[stateWith(10), stateWith(20)]]
    )
    const ints = scene as unknown as {
      p1Display: { x: number; y: number } | null
      timeDisplay: { x: number; y: number } | null
    }
    expect(ints.p1Display!.x).toBeCloseTo(-88, 10)
    expect(ints.p1Display!.y).toBeCloseTo(-290.2, 10)
    expect(ints.timeDisplay!.x).toBeCloseTo(-87.6053, 4)
    expect(ints.timeDisplay!.y).toBeCloseTo(-317, 10)
    scene.destroy()
  })

  it('#199: 一時停止中は自動送りが止まり、再開で再び進む', () => {
    const { scene } = threeStepScene()
    expect(scene.isPaused).toBe(false)
    scene.togglePlayPause()
    expect(scene.isPaused).toBe(true)
    scene.update(REPLAY_STEP_INTERVAL_MS * 3)
    expect(scene.currentStep).toBe(0)
    // 手動ステップは一時停止中でも効く。
    scene.stepForward()
    expect(scene.currentStep).toBe(1)
    scene.togglePlayPause()
    expect(scene.isPaused).toBe(false)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(2)
    scene.destroy()
  })

  it('#199: 画面テキストにキー注記 (Esc / 矢印) が含まれない', () => {
    const { scene } = threeStepScene()
    const texts: string[] = []
    const walk = (obj: unknown): void => {
      const o = obj as { text?: unknown; children?: unknown[] }
      if (typeof o.text === 'string') texts.push(o.text)
      for (const c of o.children ?? []) walk(c)
    }
    walk(scene)
    for (const t of texts) {
      expect(t).not.toMatch(/Esc|←|→/)
    }
    // 操作ボタン (前へ / 一時停止 / 次へ / もどる) が表示されている。
    expect(texts).toContain('前へ')
    expect(texts).toContain('次へ')
    expect(texts).toContain('もどる')
    scene.destroy()
  })
})

describe('ReplayScene の終了ボタンスタイル (Issue #198、#199 で終了行から操作ボタンへ、#235 で左上 BackButton へ)', () => {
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

  function exitTextOf(scene: ReplayScene): Text {
    // Issue #235 で離脱ボタンは右下スタックを離れ、左上の
    // BackButton (backButton) になったため、そのラベル Text を特定する。
    const label = scene.backButton.children.find(c => c instanceof Text)
    if (!label) throw new Error('もどる のラベル Text が見つからない')
    return label as Text
  }

  it('TC-198-RP-01: 右下スタックの 3 ボタンは通常時に共有クリック可能スタイル (OPERABLE_FONT_SIZE_PX) でスタイル実体を共有し、左上「もどる」は BackButton 級 (20px) の別スタイルで eventMode static / cursor pointer', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    const exitText = exitTextOf(scene)
    // 「もどる」は BackButton 級: 20px の共有スタイル (OPERABLE ではない)。
    expectClickable(exitText.style, 20)
    expect(exitText.style.fontSize).not.toBe(OPERABLE_FONT_SIZE_PX)
    expect(exitText.eventMode).toBe('static')
    expect(exitText.cursor).toBe('pointer')
    // スタックの 3 ボタンは同じ base スタイル実体を使う (factory の共有)。
    const ints = scene as unknown as {
      prevButton: { text: Text }
      playPauseButton: { text: Text }
      nextButton: { text: Text }
    }
    const stack = [ints.prevButton, ints.playPauseButton, ints.nextButton]
    for (const b of stack) {
      expect(b.text.style).toBe(stack[0].text.style)
      expect(b.text.style).not.toBe(exitText.style)
      expectClickable(b.text.style, OPERABLE_FONT_SIZE_PX)
    }
    scene.destroy()
  })

  it('TC-198-RP-02: 左上「もどる」(BackButton) の hover で hover スタイルになり、pointerout で戻り、pointertap で onExit が 1 回呼ばれる', () => {
    const onExit = vi.fn()
    const scene = new ReplayScene({ onExit })
    const exitText = exitTextOf(scene)
    exitText.emit('pointerover', {} as FederatedPointerEvent)
    expectClickable(exitText.style, 20, true)
    exitText.emit('pointerout', {} as FederatedPointerEvent)
    expectClickable(exitText.style, 20)
    exitText.emit('pointertap', {} as FederatedPointerEvent)
    expect(onExit).toHaveBeenCalledTimes(1)
    scene.destroy()
  })
})

// ----------------------------------------------------------------------
// 観点 C〜F: ReplayScene の構造・安定性・一時停止・キー注記なし (Issue #199)
// ----------------------------------------------------------------------

// (FederatedPointerEvent はファイル先頭で import 済み)
import { CELL_SIZE } from '../constants/colors'
import type { BlockValue, QueuedPiece } from '../types/GameState'
import { BoardRenderer } from './BoardRenderer'
import { NextPanel } from './NextPanel'
import { PlayerBoard } from './PlayerBoard'
import {
  backNavPosition,
  KIFU_PREV_EXTRA_GAP_PX,
  replayControlsStack,
  scoreDisplayAnchor,
  singleLayout,
  battleLayout,
  battleNixieLayout,
  VIEW_H,
  VIEW_W,
} from './layout'

interface Replay199Internals {
  boards: PlayerBoard[]
}
interface Board199Internals {
  renderer: BoardRenderer | null
  nextPanel: NextPanel | null
  plate: unknown
  beaker: unknown
  snapRenderer: boolean
}
interface Renderer199Internals {
  options: { snap?: boolean }
}
interface NextPanel199Internals {
  shown: [QueuedPiece, QueuedPiece] | null
}

const replay199Internals = (s: ReplayScene): Replay199Internals =>
  s as unknown as Replay199Internals
const board199Internals = (b: PlayerBoard): Board199Internals =>
  b as unknown as Board199Internals
const nextShown = (b: PlayerBoard): [QueuedPiece, QueuedPiece] | null =>
  (board199Internals(b).nextPanel as unknown as NextPanel199Internals).shown

/** シーン配下の全 Text を集める。 */
function collectTexts(root: unknown): Text[] {
  const out: Text[] = []
  const walk = (obj: unknown): void => {
    const o = obj as { text?: unknown; children?: unknown[] }
    if (typeof o.text === 'string') out.push(obj as Text)
    for (const c of o.children ?? []) walk(c)
  }
  walk(root)
  return out
}

/** target が root の子孫 (root 自身を含む) かどうかを祖先辿りで判定する。 */
function isDescendantOf(root: unknown, target: unknown): boolean {
  if (root === target) return true
  const children = (root as { children?: unknown[] }).children ?? []
  return children.some(c => isDescendantOf(c, target))
}

function findControl(scene: ReplayScene, label: string): Text {
  const found = collectTexts(scene).find(t => t.text === label)
  expect(found, `control text "${label}"`).toBeDefined()
  return found!
}

function queuedSingle(value: BlockValue): QueuedPiece {
  return { shape: 'single', cells: [{ value, dCol: 0, dRow: 0 }] }
}

function stateWithQueue(score: number, q: [BlockValue, BlockValue]): GameState {
  const s = stateWith(score)
  s.nextBlocks = [queuedSingle(q[0]), queuedSingle(q[1])]
  return s
}

const CONTROL_LABELS = ['前へ', '一時停止', '次へ', 'もどる'] as const

/** pointertap の emit 用スタブ (ハンドラは引数を使わない)。 */
const stubPointerEvent = {} as FederatedPointerEvent

describe('ReplayScene の構造 (Issue #199, 観点 C)', () => {
  it('C13: 単独 setReplay で PlayerBoard がライブ構成 (renderer / nextPanel / plate / beaker) を持ち snap が有効', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    const boards = replay199Internals(scene).boards
    expect(boards).toHaveLength(1)
    const board = boards[0]
    expect(board).toBeInstanceOf(PlayerBoard)
    const bi = board199Internals(board)
    expect(bi.renderer).toBeInstanceOf(BoardRenderer)
    expect(bi.nextPanel).toBeInstanceOf(NextPanel)
    expect(bi.plate).not.toBeNull()
    expect(bi.beaker).not.toBeNull()
    expect(board.children).toContain(bi.renderer)
    expect(board.children).toContain(bi.nextPanel)
    expect(bi.snapRenderer).toBe(true)
    expect((bi.renderer as unknown as Renderer199Internals).options.snap).toBe(
      true
    )
    scene.destroy()
  })

  it('C14: Next パネルの表示キューはステップ 0 でも前進後でも現在スナップショットの nextBlocks と一致する', () => {
    const initial = stateWithQueue(0, [1, 2])
    const after1 = stateWithQueue(70, [3, 4])
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([initial], [[after1]])
    const board = replay199Internals(scene).boards[0]
    expect(nextShown(board)).toEqual(initial.nextBlocks)
    scene.stepForward()
    expect(scene.currentStep).toBe(1)
    // 初期キューではなく、進んだ先のスナップショットのキューであること。
    expect(nextShown(board)).toEqual(after1.nextBlocks)
    expect(nextShown(board)).not.toEqual(initial.nextBlocks)
    scene.destroy()
  })

  it('C15: ステップ往復と自動送りを繰り返しても盤面コンテナの位置・スケールと盤面インスタンスは不変 (セル単位のピクセル安定は BoardRenderer の snap テスト B8–B12 が担う)', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    const snapshots = Array.from({ length: 12 }, (_, i) => [
      stateWith((i + 1) * 10),
    ])
    scene.setReplay([stateWith(0)], snapshots)
    const boards = replay199Internals(scene).boards
    const first = boards[0]
    const recorded = {
      x: first.x,
      y: first.y,
      scaleX: first.scale.x,
      scaleY: first.scale.y,
    }
    const checkStable = (): void => {
      expect(replay199Internals(scene).boards).toHaveLength(1)
      expect(replay199Internals(scene).boards[0]).toBe(first)
      expect(first.x).toBe(recorded.x)
      expect(first.y).toBe(recorded.y)
      expect(first.scale.x).toBe(recorded.scaleX)
      expect(first.scale.y).toBe(recorded.scaleY)
    }
    checkStable()
    for (let i = 0; i < 10; i++) {
      scene.stepForward()
      checkStable()
      scene.stepBack()
      checkStable()
      scene.update(REPLAY_STEP_INTERVAL_MS) // 自動送りで 1 手進む
      checkStable()
    }
    scene.destroy()
  })

  it('C16: 盤面位置は layout 関数の結果を中心原点へ変換したものと一致する (single / battle)', () => {
    const boardW = 5 * CELL_SIZE
    const boardH = 10 * CELL_SIZE
    const single = new ReplayScene({ onExit: vi.fn() })
    single.setReplay([stateWith(0)], [])
    const sl = singleLayout('landscape', boardW, boardH)
    const sb = replay199Internals(single).boards[0]
    expect(sb.x).toBe(sl.boardX - VIEW_W / 2)
    expect(sb.y).toBe(sl.boardY - VIEW_H / 2)
    single.destroy()

    const battle = new ReplayScene({ onExit: vi.fn() })
    battle.setReplay([stateWith(0), stateWith(0)], [])
    const vl = battleLayout(boardW, boardH)
    const vb = replay199Internals(battle).boards
    expect(vb[0].x).toBe(vl.p1BoardX - VIEW_W / 2)
    expect(vb[0].y).toBe(vl.boardY - VIEW_H / 2)
    expect(vb[1].x).toBe(vl.p2BoardX - VIEW_W / 2)
    expect(vb[1].y).toBe(vl.boardY - VIEW_H / 2)
    battle.destroy()
  })

  it('C17: attachInputs なしでも「もどる」のタップで onExit がちょうど 1 回呼ばれる', () => {
    const onExit = vi.fn()
    const scene = new ReplayScene({ onExit })
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    const titleText = findControl(scene, 'もどる')
    // 「もどる」は左上の BackButton (backButton) のラベルである。
    expect(scene.backButton.children).toContain(titleText)
    titleText.emit('pointertap', stubPointerEvent)
    expect(onExit).toHaveBeenCalledTimes(1)
    scene.destroy()
  })

  it('C18: 「前へ」「次へ」のタップでステップが動き、両端でクランプする', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([stateWith(0)], [[stateWith(70)], [stateWith(140)]])
    findControl(scene, '前へ').emit('pointertap', stubPointerEvent)
    expect(scene.currentStep).toBe(0)
    findControl(scene, '次へ').emit('pointertap', stubPointerEvent)
    expect(scene.currentStep).toBe(1)
    findControl(scene, '次へ').emit('pointertap', stubPointerEvent)
    expect(scene.currentStep).toBe(2)
    findControl(scene, '次へ').emit('pointertap', stubPointerEvent)
    expect(scene.currentStep).toBe(2)
    findControl(scene, '前へ').emit('pointertap', stubPointerEvent)
    expect(scene.currentStep).toBe(1)
    scene.destroy()
  })

  it('C19: 右下スタックの操作テキストは 3 種が各 1 つだけあり、全て eventMode=static・anchor (1, 0.5) で hitArea が右端アンカーから左へスロット全体 (幅 = スロット幅、高さ 60 = 行ピッチ)、「もどる」は左上 BackButton (anchor (0, 0.5)・判定 110×46) とパネル側の計 2 つ', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([stateWith(0)], [[stateWith(70)]], undefined, undefined, {
      highlights: [
        {
          kind: 'chain',
          moveIndex: 0,
          stepIndex: 1,
          player: 0,
          chainLevel: 3,
          elapsedMs: 800,
        },
      ],
    })
    const texts = collectTexts(scene)
    // ラベル → スロット幅 (ReplayScene の makeButton 呼び出しと対応)。
    const slotWidths: Record<string, number> = {
      前へ: 140,
      一時停止: 240,
      次へ: 140,
    }
    for (const label of ['前へ', '一時停止', '次へ'] as const) {
      const matches = texts.filter(t => t.text === label)
      expect(matches, `label "${label}"`).toHaveLength(1)
      expect(matches[0].eventMode).toBe('static')
      expect(matches[0].anchor.x).toBe(1)
      expect(matches[0].anchor.y).toBe(0.5)
      const slotW = slotWidths[label]
      const hitArea = matches[0].hitArea as {
        x: number
        y: number
        width: number
        height: number
        contains(x: number, y: number): boolean
      } | null
      expect(hitArea, `label "${label}"`).not.toBeNull()
      // 判定矩形は右端 (ローカル 0) から左へスロット幅ぶん張る。
      expect(hitArea!.x).toBe(-slotW)
      expect(hitArea!.y).toBe(-30)
      expect(hitArea!.width).toBe(slotW)
      expect(hitArea!.height).toBe(60)
      expect(hitArea!.contains(-1, 0)).toBe(true)
      // 注: Pixi の Rectangle.contains は右端排他のため、右端ちょうど
      // (0, 0) は含まれない (仕様表の (0,0)=true とは異なる実装実挙動。
      // 最終報告で矛盾として明記する)。
      expect(hitArea!.contains(0, 0)).toBe(false)
      expect(hitArea!.contains(1, 0)).toBe(false)
      expect(hitArea!.contains(-slotW + 1, -29)).toBe(true)
      expect(hitArea!.contains(-slotW - 1, 0)).toBe(false)
      expect(hitArea!.contains(-slotW / 2, 31)).toBe(false)
      expect(hitArea!.contains(-slotW / 2, -31)).toBe(false)
    }
    // 「もどる」はシーン全体で 2 つあるのが正当 (Issue #346):
    // 退出用の左上 BackButton (backButton) と、ハイライトパネルを
    // 閉じるための BackButton (highlightPanelCloseButton)。両者は
    // 同一座標・同一ラベルで、パネル非表示時はパネル側が見えず、
    // 表示中は dim の下層 + 同一位置で 1 つに見える。
    // 退出ボタン側は左端アンカー (0, 0.5)、判定は (0, −23) から
    // 110×46 (BackButton 既定の BACK_BUTTON_HIT_WIDTH_PX × 行高 46)。
    const titleMatches = texts.filter(t => t.text === 'もどる')
    expect(titleMatches).toHaveLength(2)
    const outsidePanel = titleMatches.filter(t =>
      isDescendantOf(scene.backButton, t)
    )
    const inPanel = titleMatches.filter(t =>
      isDescendantOf(scene.highlightPanelCloseButton, t)
    )
    expect(outsidePanel).toHaveLength(1)
    expect(inPanel).toHaveLength(1)
    const titleText = outsidePanel[0]
    expect(scene.backButton.children).toContain(titleText)
    expect(scene.highlightPanelCloseButton.children).toContain(inPanel[0])
    expect(titleText.eventMode).toBe('static')
    expect(titleText.anchor.x).toBe(0)
    expect(titleText.anchor.y).toBe(0.5)
    expect(titleText.hitArea).toEqual(new Rectangle(0, -23, 110, 46))
    // パネルは初期状態では非表示。パネル (閉じるボタン側) は退出
    // ボタンより後に addChild されるため、開くと前面に来る。
    const panel = (scene as unknown as { highlightPanel: Container })
      .highlightPanel
    expect(panel.visible).toBe(false)
    expect(scene.children.indexOf(panel)).toBeGreaterThan(
      scene.children.indexOf(scene.backButton)
    )
    scene.openHighlightPanel()
    expect(panel.visible).toBe(true)
    scene.destroy()
  })
})

describe('ReplayScene の一時停止セマンティクス (Issue #199, 観点 D)', () => {
  function threeStep(onExit = vi.fn()): ReplayScene {
    const scene = new ReplayScene({ onExit })
    scene.setReplay([stateWith(0)], [[stateWith(70)], [stateWith(140)]])
    return scene
  }

  it('D20: 一時停止中の大きな update では進まず、隠れた蓄積もない (再開後は INTERVAL-1 で進まず +1 で進む)', () => {
    const scene = threeStep()
    scene.togglePlayPause()
    scene.update(100_000)
    expect(scene.currentStep).toBe(0)
    scene.togglePlayPause()
    scene.update(REPLAY_STEP_INTERVAL_MS - 1)
    expect(scene.currentStep).toBe(0)
    scene.update(1)
    expect(scene.currentStep).toBe(1)
    scene.destroy()
  })

  it('D21: 400ms 蓄積 → 一時停止 → 再開 → 400ms では進まず、もう 400ms でちょうど 1 手進む', () => {
    const scene = threeStep()
    scene.update(400)
    expect(scene.currentStep).toBe(0)
    scene.togglePlayPause()
    scene.togglePlayPause()
    scene.update(400)
    expect(scene.currentStep).toBe(0)
    scene.update(400)
    expect(scene.currentStep).toBe(1)
    scene.destroy()
  })

  it('D22: 「一時停止」テキストのタップで isPaused が切り替わり、ラベルが 再生 ⇄ 一時停止 になる', () => {
    const scene = threeStep()
    const button = findControl(scene, '一時停止')
    button.emit('pointertap', stubPointerEvent)
    expect(scene.isPaused).toBe(true)
    expect(button.text).toBe('再生')
    button.emit('pointertap', stubPointerEvent)
    expect(scene.isPaused).toBe(false)
    expect(button.text).toBe('一時停止')
    scene.destroy()
  })

  it('D23: 最終ステップで一時停止 → 再開して大きく update しても最終ステップに留まる (巻き戻らない)', () => {
    const scene = threeStep()
    scene.stepForward()
    scene.stepForward()
    expect(scene.currentStep).toBe(2)
    scene.togglePlayPause()
    scene.togglePlayPause()
    scene.update(100_000)
    expect(scene.currentStep).toBe(2)
    scene.destroy()
  })

  it('D24: 前進 + 一時停止の後に setReplay し直すと isPaused=false / ステップ 0 / ラベル初期化され、自動送りが効く', () => {
    const scene = threeStep()
    // Issue #318: 手動の前進自体が自動ポーズを伴う。
    scene.stepForward()
    expect(scene.isPaused).toBe(true)
    scene.setReplay([stateWith(0)], [[stateWith(70)], [stateWith(140)]])
    expect(scene.isPaused).toBe(false)
    expect(scene.currentStep).toBe(0)
    expect(findControl(scene, '一時停止')).toBeDefined()
    expect(collectTexts(scene).some(t => t.text === '再生')).toBe(false)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(1)
    scene.destroy()
  })
})

describe('ReplayScene のキー注記なし (Issue #199, 観点 E)', () => {
  it('E25: ステップ後も一時停止トグル後も、全ての子孫 Text にキー注記パターンが無い', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([stateWith(0)], [[stateWith(70)], [stateWith(140)]])
    const forbidden = /Esc|Escape|←|→|↑|↓|\([A-Za-z]\)|\[\d\]/
    const checkAll = (): void => {
      const texts = collectTexts(scene)
      expect(texts.length).toBeGreaterThan(0)
      for (const t of texts) expect(t.text).not.toMatch(forbidden)
    }
    checkAll()
    scene.stepForward()
    checkAll()
    scene.togglePlayPause()
    checkAll()
    scene.togglePlayPause()
    checkAll()
    scene.destroy()
  })
})

describe('ReplayScene の対戦リプレイ (Issue #199, 観点 F)', () => {
  it('F27: 2 プレイヤーで盤面が 2 つとも PlayerBoard で x が異なり、どちらも snap / 凍結構成になる', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay(
      [stateWith(0), stateWith(0)],
      [[stateWith(10), stateWith(20)]]
    )
    const boards = replay199Internals(scene).boards
    expect(boards).toHaveLength(2)
    for (const board of boards) {
      expect(board).toBeInstanceOf(PlayerBoard)
      const bi = board199Internals(board)
      expect(bi.snapRenderer).toBe(true)
      expect(bi.renderer).toBeInstanceOf(BoardRenderer)
      expect(
        (bi.renderer as unknown as Renderer199Internals).options.snap
      ).toBe(true)
      expect(bi.nextPanel).toBeInstanceOf(NextPanel)
      expect(bi.plate).not.toBeNull()
      expect(bi.beaker).not.toBeNull()
    }
    expect(boards[0].x).not.toBe(boards[1].x)
    scene.destroy()
  })

  it('F28: 前進・後退のたびに両盤面の getState() がそのステップの各プレイヤースナップショットと一致する', () => {
    const p1a = stateWith(0)
    const p2a = stateWith(0)
    const p1b = stateWith(10)
    const p2b = stateWith(20)
    const p1c = stateWith(30)
    const p2c = stateWith(40)
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay(
      [p1a, p2a],
      [
        [p1b, p2b],
        [p1c, p2c],
      ]
    )
    const boards = replay199Internals(scene).boards
    expect(boards[0].getState()).toBe(p1a)
    expect(boards[1].getState()).toBe(p2a)
    scene.stepForward()
    expect(boards[0].getState()).toBe(p1b)
    expect(boards[1].getState()).toBe(p2b)
    scene.stepForward()
    expect(boards[0].getState()).toBe(p1c)
    expect(boards[1].getState()).toBe(p2c)
    scene.stepBack()
    expect(boards[0].getState()).toBe(p1b)
    expect(boards[1].getState()).toBe(p2b)
    scene.stepBack()
    // 後退し切ると両盤面とも初期局面へ戻る。
    expect(boards[0].getState()).toBe(p1a)
    expect(boards[1].getState()).toBe(p2a)
    scene.destroy()
  })

  it('F29: 対戦でも操作ラベル 4 種はパネル外で各 1 つだけ (「もどる」はパネル側にもう 1 つ)', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay(
      [stateWith(0), stateWith(0)],
      [[stateWith(10), stateWith(20)]]
    )
    const texts = collectTexts(scene)
    // 一意性の検証は「パネル外のテキスト」に限定する: ハイライト
    // パネルの閉じるボタン (highlightPanelCloseButton) も「もどる」
    // で、シーン全体では 2 つあるのが正当 (Issue #346)。
    for (const label of CONTROL_LABELS) {
      const outsidePanel = texts.filter(
        t =>
          t.text === label &&
          !isDescendantOf(scene.highlightPanelCloseButton, t)
      )
      expect(outsidePanel, `label "${label}"`).toHaveLength(1)
    }
    // パネル側の「もどる」が別途 1 つあることも固定する。
    const panelBack = texts.filter(
      t =>
        t.text === 'もどる' &&
        isDescendantOf(scene.highlightPanelCloseButton, t)
    )
    expect(panelBack).toHaveLength(1)
    scene.destroy()
  })
})

// ----------------------------------------------------------------------
// 観点 (Issue #203): ReplayScene のローカライズ
// (#199 でヒント文と終了行は操作ボタンへ置き換わったため、購読の
//  追随先は操作ボタンのラベルとステップラベルになった。Issue #235 で
//  離脱ボタンは左上の BackButton になり (Issue #343 でラベルは
//  「もどる」)、そのラベルは BackButton 自身の言語購読が追随する)
// ----------------------------------------------------------------------

interface Replay203Internals {
  prevButton: { text: Text }
  playPauseButton: { text: Text }
  nextButton: { text: Text }
}

const internals203Of = (s: ReplayScene): Replay203Internals =>
  s as unknown as Replay203Internals

describe('ReplayScene のローカライズ (Issue #203)', () => {
  const scenes: ReplayScene[] = []

  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
    localStorage.clear()
  })

  function makeScene(): ReplayScene {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scenes.push(scene)
    return scene
  }

  it('T203-P-01: 保存済み en では操作ボタンが英語になる', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const scene = makeScene()
    const internals = internals203Of(scene)
    expect(internals.prevButton.text.text).toBe('PREV')
    expect(internals.playPauseButton.text.text).toBe('PAUSE')
    expect(internals.nextButton.text.text).toBe('NEXT')
    expect(scene.backButton.label).toBe('BACK')
  })

  it('T203-P-02: en でもニキシー手数表示は言語に依存せず N/M 形式で進み、ステップラベルのプレーンテキストは存在しない', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const scene = makeScene()
    scene.setReplay([stateWith(0)], [[stateWith(70)], [stateWith(140)]])
    expect(stepLabelOf(scene)).toBeUndefined()
    expect(scene.getNixieMovesString()).toBe('0/2')
    scene.stepForward()
    expect(scene.getNixieMovesString()).toBe('1/2')
    for (const txt of collectTexts(scene)) {
      expect(txt.text).not.toMatch(/START \(|MOVE \d/)
    }
  })

  it('T203-P-03: 言語変更は同じ個体の操作ボタンへその場で効き、ニキシー手数表示は言語で変わらず、destroy 後は例外なく文言も変わらない', () => {
    const scene = makeScene()
    scene.setReplay([stateWith(0)], [[stateWith(70)], [stateWith(140)]])
    const internals = internals203Of(scene)
    expect(internals.prevButton.text.text).toBe('前へ')
    expect(internals.playPauseButton.text.text).toBe('一時停止')
    expect(internals.nextButton.text.text).toBe('次へ')
    expect(scene.backButton.label).toBe('もどる')
    expect(stepLabelOf(scene)).toBeUndefined()
    expect(scene.getNixieMovesString()).toBe('0/2')

    setLanguage('en')
    expect(internals.prevButton.text.text).toBe('PREV')
    expect(internals.playPauseButton.text.text).toBe('PAUSE')
    expect(internals.nextButton.text.text).toBe('NEXT')
    expect(scene.backButton.label).toBe('BACK')
    // ニキシー表示は言語非依存 (数字グリフのみ)。
    expect(scene.getNixieMovesString()).toBe('0/2')

    setLanguage('ja')
    expect(internals.prevButton.text.text).toBe('前へ')
    expect(internals.playPauseButton.text.text).toBe('一時停止')
    expect(internals.nextButton.text.text).toBe('次へ')
    expect(scene.backButton.label).toBe('もどる')
    expect(scene.getNixieMovesString()).toBe('0/2')

    // destroy 後は購読解除済み: setLanguage は例外なく、破棄済み
    // シーンの文言も変わらない。「もどる」のラベルは destroy で
    // Text.text が null 化されるため、BackButton.test.ts の BB203-T03
    // と同じく text への代入が destroy 後に走らないことで検証する。
    const exitLabel = scene.backButton.children.find(
      c => c instanceof Text
    ) as Text
    let assignments = 0
    let current = exitLabel.text
    Object.defineProperty(exitLabel, 'text', {
      configurable: true,
      get: () => current,
      set: (v: string) => {
        assignments++
        current = v
      },
    })
    scene.destroy()
    const afterDestroy = assignments
    expect(() => setLanguage('en')).not.toThrow()
    expect(assignments).toBe(afterDestroy)
    expect(current).toBe('もどる')
  })
})

describe('ReplayScene 操作行の右下配置 (Issue #224)', () => {
  interface BtnT {
    container: import('pixi.js').Container
    text: Text
    slotWidthPx: number
  }
  interface Replay224Internals {
    prevButton: BtnT
    playPauseButton: BtnT
    nextButton: BtnT
  }
  const rInts = (s: ReplayScene): Replay224Internals =>
    s as unknown as Replay224Internals

  const scenes: ReplayScene[] = []
  beforeEach(() => {
    localStorage.clear()
  })
  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
    localStorage.clear()
  })

  function makeReplay(): ReplayScene {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scenes.push(scene)
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    return scene
  }

  it('P226-RP-19: 操作スタックは全コンテナ x=392・y=[147,207,267] (replayControlsStack の導出通り、上→下: 前へ/一時停止・再生/次へ)、最下行下端 297・最上行上端 117、判定左端は [252,152,252]、「もどる」は左上 (backNavPosition)', () => {
    const scene = makeReplay()
    const ints = rInts(scene)
    const buttons = [ints.prevButton, ints.playPauseButton, ints.nextButton]
    expect(buttons.map(b => b.slotWidthPx)).toEqual([140, 240, 140])
    expect(buttons.map(b => b.text.text)).toEqual(['前へ', '一時停止', '次へ'])
    const stack = replayControlsStack(VIEW_W, VIEW_H, 60, 3)
    for (const b of buttons) expect(b.container.x).toBe(stack.rightX)
    expect(stack.rightX).toBe(392)
    expect(buttons.map(b => b.container.y)).toEqual(stack.rowCenterYs)
    expect(stack.rowCenterYs).toEqual([147, 207, 267])
    // 最下行の下端 = 267 + 30 = 297、最上行の上端 = 147 − 30 = 117。
    expect(buttons[2].container.y + 30).toBe(297)
    expect(buttons[0].container.y - 30).toBe(117)
    // 判定左端 (グローバル) = 392 − スロット幅。
    expect(buttons.map(b => b.container.x - b.slotWidthPx)).toEqual([
      252, 152, 252,
    ])
    // 「もどる」はスタックに無く、左上に BackButton として置かれる。
    expect(scene.backButton.x).toBe(backNavPosition(VIEW_W, VIEW_H).x)
    expect(scene.backButton.y).toBe(backNavPosition(VIEW_W, VIEW_H).y)
    expect(backNavPosition(VIEW_W, VIEW_H)).toEqual({ x: -392, y: -317 })
  })

  it('P226-RP-20: EN でもスロット幅・右端・中心 y は JA と不変 (文言の長さで配置が動かない)', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const scene = makeReplay()
    const ints = rInts(scene)
    expect(scene.backButton.label).toBe('BACK')
    expect(
      [ints.prevButton, ints.playPauseButton, ints.nextButton].map(
        b => b.slotWidthPx
      )
    ).toEqual([140, 240, 140])
    for (const b of [ints.prevButton, ints.playPauseButton, ints.nextButton]) {
      expect(b.container.x).toBe(392)
    }
    expect(
      [ints.prevButton, ints.playPauseButton, ints.nextButton].map(
        b => b.container.y
      )
    ).toEqual([147, 207, 267])
    // 「もどる」は EN でも左上 (backNavPosition) のまま。
    expect(scene.backButton.x).toBe(backNavPosition(VIEW_W, VIEW_H).x)
    expect(scene.backButton.y).toBe(backNavPosition(VIEW_W, VIEW_H).y)
  })

  it('N226-RP-02: シーンのスタック幾何は全コンテナ x=392、y=[147,207,267] を表示順に持ち、y の重複がなく anchor は (1, 0.5)', () => {
    const scene = makeReplay()
    const ints = rInts(scene)
    const buttons = [ints.prevButton, ints.playPauseButton, ints.nextButton]
    expect(buttons.map(b => b.container.x)).toEqual([392, 392, 392])
    const ys = buttons.map(b => b.container.y)
    expect(ys).toEqual([147, 207, 267])
    expect(new Set(ys).size).toBe(3)
    for (const b of buttons) {
      expect(b.text.anchor.x).toBe(1)
      expect(b.text.anchor.y).toBe(0.5)
    }
  })

  it('N226-RP-03: リプレイ判定は右端ローカル 0 (グローバル 392)・左端 −slotW (グローバル 252/152/252)・高さ 60 で、縦に重なり・隙間なくタイルする', () => {
    const scene = makeReplay()
    const ints = rInts(scene)
    const buttons = [ints.prevButton, ints.playPauseButton, ints.nextButton]
    const expectedLefts = [252, 152, 252]
    buttons.forEach((b, i) => {
      const hit = b.text.hitArea as unknown as {
        x: number
        y: number
        width: number
        height: number
      }
      expect(hit.x + hit.width).toBe(0)
      expect(b.container.x + hit.x + hit.width).toBe(392)
      expect(hit.x).toBe(-b.slotWidthPx)
      expect(b.container.x + hit.x).toBe(expectedLefts[i])
      expect(hit.height).toBe(60)
      expect(hit.y).toBe(-30)
    })
    // 縦タイル: 上の行の下端 = 下の行の上端。
    for (let i = 1; i < buttons.length; i++) {
      expect(buttons[i - 1].container.y + 30).toBe(buttons[i].container.y - 30)
    }
  })
})

// ----------------------------------------------------------------------
// Issue #235: リプレイの離脱ボタンは左上の BackButton
// Issue #343: ラベルは「タイトルへ」→「もどる」(BackButton 既定)
// ----------------------------------------------------------------------

describe('ReplayScene の左上「もどる」(Issue #235, Issue #343)', () => {
  it('R235-RP-01: 右下スタックは [前へ, 一時停止, 次へ] の 3 つだけ、backButton は左上 (backNavPosition) の BackButton 級 (20px・既定の判定 110×46) で、タップで onExit が発火する', () => {
    const onExit = vi.fn()
    const scene = new ReplayScene({ onExit })
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    const ints = scene as unknown as {
      prevButton: { text: Text }
      playPauseButton: { text: Text }
      nextButton: { text: Text }
    }
    // スタックのラベルは 3 種のみ (もどるは含まれない)。
    expect([
      ints.prevButton.text.text,
      ints.playPauseButton.text.text,
      ints.nextButton.text.text,
    ]).toEqual(['前へ', '一時停止', '次へ'])
    // 左上・BackButton 級 (20px)。
    const nav = backNavPosition(VIEW_W, VIEW_H)
    expect(scene.backButton.x).toBe(nav.x)
    expect(scene.backButton.y).toBe(nav.y)
    expect(scene.backButton.label).toBe('もどる')
    const label = scene.backButton.children.find(c => c instanceof Text) as Text
    expect(label.style.fontSize).toBe(20)
    expect(label.style.fontSize).not.toBe(OPERABLE_FONT_SIZE_PX)
    // Issue #343: TITLE_BACK_BUTTON_OPTIONS は渡さず BackButton 既定
    // (BACK_BUTTON_HIT_WIDTH_PX = 110) の判定になる。
    expect(label.hitArea).toEqual(new Rectangle(0, -23, 110, 46))
    // タップで終了コールバックがちょうど 1 回発火する。
    label.emit('pointertap', stubPointerEvent)
    expect(onExit).toHaveBeenCalledTimes(1)
    scene.destroy()
  })

  it('T343-09: 離脱ラベルは ja「もどる」/ en「BACK」で言語切替に追随し、「タイトルへ」の文言はリプレイ画面内のどこにも残っていない', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    expect(scene.backButton.label).toBe('もどる')
    expect(
      collectTexts(scene).filter(t => t.text === 'タイトルへ')
    ).toHaveLength(0)
    // BackButton 自身の言語購読で en は 'BACK' になる (専用キー
    // replayToTitle は Issue #343 で辞書から削除済み)。
    setLanguage('en')
    expect(scene.backButton.label).toBe('BACK')
    expect(
      collectTexts(scene).filter(t => t.text === 'BACK TO TITLE')
    ).toHaveLength(0)
    setLanguage('ja')
    expect(scene.backButton.label).toBe('もどる')
    scene.destroy()
  })
})

// ----------------------------------------------------------------------
// Issue #252: 対戦リプレイの一時停止 / 再生行のスコープ例外 (26px)。
// Issue #317 の波及修正で棋譜行 (45px) と前へ / 次へ行 (41px) も
// 同じ 108px 予算の例外に加わった。シングルのリプレイは全行 50px。
// ----------------------------------------------------------------------

describe('ReplayScene の対戦リプレイ例外サイズ (Issue #252)', () => {
  interface Btn252 {
    text: Text
    baseStyle: TextStyle
    hoverStyle: TextStyle
  }
  interface Replay252Internals {
    prevButton: Btn252
    playPauseButton: Btn252
    nextButton: Btn252
  }
  const r252 = (s: ReplayScene): Replay252Internals =>
    s as unknown as Replay252Internals

  const scenes: ReplayScene[] = []
  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
  })

  function makeReplay(playerCount: 1 | 2): ReplayScene {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scenes.push(scene)
    if (playerCount === 2) {
      scene.setReplay(
        [stateWith(0), stateWith(0)],
        [[stateWith(10), stateWith(20)]]
      )
    } else {
      scene.setReplay([stateWith(0)], [[stateWith(70)]])
    }
    return scene
  }

  it('P252-RP-01: 対戦リプレイでは一時停止行が例外の 26px (base / hover 対とも) になり、前へ / 次へは例外の 41px になる', () => {
    // 26px の幾何導出 (Issue #317 レビューで付け直し): 間隔 124 化で
    // P2 盤面右端 (中心原点) は +276、スタック右端は 392。8px の隙間
    // 要件ではラベル幅 ≤ 392 − 276 − 8 = 108px。最長ラベル en
    // 「RESUME」(50px 時 206.9px、ReplayScene.ts の実測) は 26px で
    // 206.9 × 26/50 = 107.6px (左端 392 − 107.6 = 284.4、隙間 8.4px)、
    // ja「一時停止」は 4em = 104px (隙間 12px)。29px では RESUME が
    // 120.0px で要件 (≤108px) を破るため 26px が確定値。
    expect(206.9 * (26 / 50)).toBeCloseTo(107.6, 1)
    expect(206.9 * (26 / 50)).toBeLessThanOrEqual(392 - 276 - 8)
    expect(392 - 206.9 * (26 / 50) - 276).toBeCloseTo(8.4, 1)
    expect(4 * 26).toBe(104)
    expect(392 - 4 * 26 - 276).toBe(12)
    expect(206.9 * (29 / 50)).toBeGreaterThan(392 - 276 - 8)
    const scene = makeReplay(2)
    const ints = r252(scene)
    // 一時停止行: 現在のスタイル・base・hover の全てが 26px 例外対。
    expect(ints.playPauseButton.text.style.fontSize).toBe(26)
    expect(ints.playPauseButton.text.style.fontSize).not.toBe(
      OPERABLE_FONT_SIZE_PX
    )
    expect(ints.playPauseButton.baseStyle.fontSize).toBe(26)
    expect(ints.playPauseButton.hoverStyle.fontSize).toBe(26)
    expect(ints.playPauseButton.text.style).toBe(ints.playPauseButton.baseStyle)
    // hover 往復でも 26px のまま (blur は 26 × 14/128 の通常 / 2 倍)。
    const shadow = () =>
      ints.playPauseButton.text.style.dropShadow as {
        blur: number
        alpha: number
      } | null
    expect(shadow()?.blur).toBeCloseTo(26 * (14 / 128), 5)
    expect(shadow()?.alpha).toBe(0.6)
    ints.playPauseButton.text.emit('pointerover', {} as FederatedPointerEvent)
    expect(ints.playPauseButton.text.style.fontSize).toBe(26)
    expect(ints.playPauseButton.text.style).toBe(
      ints.playPauseButton.hoverStyle
    )
    expect(shadow()?.blur).toBeCloseTo(26 * 2 * (14 / 128), 5)
    expect(shadow()?.alpha).toBe(0.95)
    ints.playPauseButton.text.emit('pointerout', {} as FederatedPointerEvent)
    expect(ints.playPauseButton.text.style.fontSize).toBe(26)
    expect(ints.playPauseButton.text.style).toBe(ints.playPauseButton.baseStyle)
    // 前へ / 次へも #317 波及で例外対象: 41px の共有例外対になる
    // (導出と予算の検証は P317-RP-01 が担う)。
    for (const b of [ints.prevButton, ints.nextButton]) {
      expect(b.text.style.fontSize).not.toBe(OPERABLE_FONT_SIZE_PX)
      expect(b.text.style.fontSize).toBe(41)
      expect(b.baseStyle.fontSize).toBe(41)
      expect(b.hoverStyle.fontSize).toBe(41)
      expect(b.text.style).toBe(b.baseStyle)
    }
  })

  it('P317-RP-01: バトルリプレイの全行で最長ラベル幅 (50px 実測値 × サイズ比) が予算 108px 以下に収まり、各例外サイズはその最大の整数 px である', () => {
    // 予算: スタック右端 392 − P2 盤面右端 276 − 隙間 8 = 108px。
    const BUDGET_PX = 392 - 276 - 8
    expect(BUDGET_PX).toBe(108)
    // 50px 時点の実測ラベル幅 (#318 の計測系: 本番ビルド +
    // ヘッドレス Chrome の Canvas 計測、clickableStyle の書体
    // スタック・700。同計測で RESUME = 206.8px となり #252 の
    // 206.9px と一致)。行ごとに全言語・全状態のラベルを列挙する。
    const rows: {
      name: string
      widthsAt50: number[]
      expectedSize: number
      button: (s: ReplayScene) => ControlButton
    }[] = [
      {
        name: '棋譜',
        widthsAt50: [100.0, 117.4], // ja「棋譜」/ en「KIFU」
        expectedSize: 45,
        button: s => s.kifuDownloadButton,
      },
      {
        name: '前へ',
        widthsAt50: [100.0, 129.1], // ja「前へ」/ en「PREV」
        expectedSize: 41,
        button: s => r252(s).prevButton as unknown as ControlButton,
      },
      {
        name: '一時停止/再生',
        widthsAt50: [200.0, 100.0, 160.6, 206.9], // 一時停止/再生/PAUSE/RESUME
        expectedSize: 26,
        button: s => r252(s).playPauseButton as unknown as ControlButton,
      },
      {
        name: '次へ',
        widthsAt50: [100.0, 129.6], // ja「次へ」/ en「NEXT」
        expectedSize: 41,
        button: s => r252(s).nextButton as unknown as ControlButton,
      },
    ]
    const scene = makeReplay(2)
    for (const row of rows) {
      const b = row.button(scene)
      const size = b.baseStyle.fontSize
      expect(size, row.name).toBe(row.expectedSize)
      expect(b.hoverStyle.fontSize, row.name).toBe(row.expectedSize)
      expect(b.text.style.fontSize, row.name).toBe(row.expectedSize)
      const widest = Math.max(...row.widthsAt50)
      // 適用サイズでは最長ラベルが予算内に収まる。
      expect(widest * (size / 50), row.name).toBeLessThanOrEqual(BUDGET_PX)
      // 1px 大きくすると予算を超える = 最大の整数 px である。
      expect(widest * ((size + 1) / 50), row.name).toBeGreaterThan(BUDGET_PX)
      // 左端と隙間も pin する (右端 392、盤面右端 276)。
      const left = 392 - widest * (size / 50)
      expect(left - 276, row.name).toBeGreaterThanOrEqual(8)
    }
    // 個別の確定値 (導出コメントと一致させる)。
    expect(117.4 * (45 / 50)).toBeCloseTo(105.7, 1)
    expect(392 - 117.4 * (45 / 50) - 276).toBeCloseTo(10.3, 1)
    expect(129.1 * (41 / 50)).toBeCloseTo(105.9, 1)
    expect(129.6 * (41 / 50)).toBeCloseTo(106.3, 1)
    expect(117.4 * (46 / 50)).toBeGreaterThan(BUDGET_PX)
    expect(129.1 * (42 / 50)).toBeGreaterThan(BUDGET_PX)
    expect(129.6 * (42 / 50)).toBeGreaterThan(BUDGET_PX)
  })

  it('P317-RP-02: シングルリプレイでは全行が 50px のままで、対戦 → シングルと setReplay し直すと全行が 50px へ戻る', () => {
    const scene = makeReplay(2)
    const ints = r252(scene)
    expect(ints.prevButton.text.style.fontSize).toBe(41)
    expect(ints.nextButton.text.style.fontSize).toBe(41)
    expect(scene.kifuDownloadButton.text.style.fontSize).toBe(45)
    scene.setReplay([stateWith(0)], [[stateWith(70)]], vi.fn())
    expect(ints.prevButton.text.style.fontSize).toBe(50)
    expect(ints.prevButton.baseStyle.fontSize).toBe(50)
    expect(ints.nextButton.text.style.fontSize).toBe(50)
    expect(ints.nextButton.baseStyle.fontSize).toBe(50)
    expect(ints.playPauseButton.text.style.fontSize).toBe(50)
    expect(scene.kifuDownloadButton.text.style.fontSize).toBe(50)
    expect(scene.kifuDownloadButton.baseStyle.fontSize).toBe(50)
    expect(scene.kifuDownloadButton.hoverStyle.fontSize).toBe(50)
  })

  it('P252-RP-02: シングルリプレイの一時停止行は 50px のままで、同じシーンへ対戦 → シングルと setReplay し直すと 26px → 50px へ戻る', () => {
    const scene = makeReplay(1)
    const ints = r252(scene)
    expect(ints.playPauseButton.text.style.fontSize).toBe(50)
    expect(ints.playPauseButton.baseStyle.fontSize).toBe(50)
    expect(ints.playPauseButton.hoverStyle.fontSize).toBe(50)

    // 対戦の棋譜を読み直すと例外がかかる。
    scene.setReplay(
      [stateWith(0), stateWith(0)],
      [[stateWith(10), stateWith(20)]]
    )
    expect(ints.playPauseButton.text.style.fontSize).toBe(26)
    expect(ints.playPauseButton.baseStyle.fontSize).toBe(26)
    expect(ints.playPauseButton.hoverStyle.fontSize).toBe(26)
    expect(ints.prevButton.text.style.fontSize).toBe(41)
    expect(ints.nextButton.text.style.fontSize).toBe(41)

    // シングルへ戻すと 50px 対へリセットされる (例外が残留しない)。
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    expect(ints.playPauseButton.text.style.fontSize).toBe(50)
    expect(ints.playPauseButton.baseStyle.fontSize).toBe(50)
    expect(ints.playPauseButton.hoverStyle.fontSize).toBe(50)
    expect(ints.playPauseButton.text.style).toBe(ints.playPauseButton.baseStyle)
    expect(ints.prevButton.text.style.fontSize).toBe(50)
    expect(ints.nextButton.text.style.fontSize).toBe(50)
  })

  it('P252-RP-03: hover 中に setReplay でスタイル対が差し替わっても hover グローが落ちない (Issue #252 レビュー N1)', () => {
    const scene = makeReplay(1)
    const ints = r252(scene)
    // 一時停止行にポインタを乗せる (50px の hover 対になる)。
    ints.playPauseButton.text.emit('pointerover', {} as FederatedPointerEvent)
    expect(ints.playPauseButton.text.style).toBe(
      ints.playPauseButton.hoverStyle
    )
    expect(ints.playPauseButton.text.style.fontSize).toBe(50)

    // hover したまま対戦の棋譜へ差し替え: 26px の hover 対が選ばれる
    // (base 対に落ちてグローが消えない)。
    scene.setReplay(
      [stateWith(0), stateWith(0)],
      [[stateWith(10), stateWith(20)]]
    )
    expect(ints.playPauseButton.baseStyle.fontSize).toBe(26)
    expect(ints.playPauseButton.hoverStyle.fontSize).toBe(26)
    expect(ints.playPauseButton.text.style).toBe(
      ints.playPauseButton.hoverStyle
    )
    expect(ints.playPauseButton.text.style.fontSize).toBe(26)

    // ポインタが離れれば新しい base 対 (26px) へ戻る。
    ints.playPauseButton.text.emit('pointerout', {} as FederatedPointerEvent)
    expect(ints.playPauseButton.text.style).toBe(ints.playPauseButton.baseStyle)
    expect(ints.playPauseButton.text.style.fontSize).toBe(26)
  })
})

// ----------------------------------------------------------------------
// Issue #298: リプレイのニキシー補助行 (CHAIN / QUOTA) 配線。
// ReplayScene.showStep() の feed がライブ (GameScene / BattleScene、
// Issue #42) と同一に setChainCount(state.chainCount) と、ゲート
// hasRemainingTargets(isTimeAttack(state), null) を通ったときだけ
// countSevens(state) を setRemainingTargets へ渡すことを固定する。
// 観測 seam は #42 テストと同じ表示器の getChainString() /
// getTargetsString() と、既存 ReplayScene テストと同じ private
// 表示器への internals アクセス。
// ----------------------------------------------------------------------

interface Replay298Internals {
  singleDisplay: NixieScoreDisplay | null
  p1Display: NixieScoreDisplay | null
  p2Display: NixieScoreDisplay | null
  timeDisplay: NixieScoreDisplay | null
}

const internals298Of = (s: ReplayScene): Replay298Internals =>
  s as unknown as Replay298Internals

/** 7 の個数・連鎖段数・モードを指定したスナップショットを作る。 */
function auxState(opts: {
  sevens?: number
  chain?: number
  mode?: GameState['mode']
  score?: number
}): GameState {
  const s = createInitialGameState()
  s.score = opts.score ?? 0
  s.chainCount = opts.chain ?? 0
  if (opts.mode) s.mode = opts.mode
  const positions: [number, number][] = [
    [9, 0],
    [9, 1],
    [9, 2],
    [9, 3],
    [9, 4],
    [8, 0],
    [8, 1],
    [8, 2],
  ]
  const sevens = opts.sevens ?? 0
  // ヘルパー自体の前提 (置いた 7 が countSevens と一致する) を担保する。
  for (let i = 0; i < sevens; i++) {
    const [r, c] = positions[i]
    s.board[r][c] = 7
  }
  expect(countSevens(s)).toBe(sevens)
  return s
}

describe('ReplayScene の補助行配線 (Issue #298)', () => {
  it('R298-01: ステップ 0 (初期局面) は初期盤面を反映する: chain 0 で CHAIN は隠れ、QUOTA は初期盤面の countSevens', () => {
    const initial = auxState({ sevens: 3, chain: 0 })
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([initial], [[auxState({ sevens: 1, chain: 1 })]])
    expect(scene.currentStep).toBe(0)
    const display = internals298Of(scene).singleDisplay
    expect(display).not.toBeNull()
    // chainCount = 0 はライブと同じ shouldShowChain ゲートで隠れる。
    expect(display!.getChainString()).toBeNull()
    // タイムアタック (createInitialGameState の既定) では初期盤面の
    // 7 の個数がそのまま QUOTA になる。
    expect(display!.getTargetsString()).toBe('03')
    scene.destroy()
  })

  it('R298-02: シングル・タイムアタックで CHAIN はステップの chainCount に、QUOTA はそのステップ盤面の countSevens に追随する (前進・後退とも)', () => {
    const s0 = auxState({ sevens: 1, chain: 0 })
    const s1 = auxState({ sevens: 2, chain: 2 })
    const s2 = auxState({ sevens: 0, chain: 1 })
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([s0], [[s1], [s2]])
    const display = internals298Of(scene).singleDisplay!

    expect(display.getChainString()).toBeNull()
    expect(display.getTargetsString()).toBe('01')

    scene.stepForward()
    expect(display.getChainString()).toBe('02')
    expect(display.getTargetsString()).toBe('02')

    scene.stepForward()
    expect(display.getChainString()).toBe('01')
    // 7 が 0 個でも QUOTA 行は消えず 00 になる (null とは別)。
    expect(display.getTargetsString()).toBe('00')

    scene.stepBack()
    expect(display.getChainString()).toBe('02')
    expect(display.getTargetsString()).toBe('02')

    scene.stepBack()
    expect(display.getChainString()).toBeNull()
    expect(display.getTargetsString()).toBe('01')
    scene.destroy()
  })

  it('R298-03: スコアアタックでは 7 があっても QUOTA は出ず (null のまま)、CHAIN は chainCount に追随する', () => {
    const s0 = auxState({ sevens: 2, chain: 0, mode: 'scoreAttack' })
    const s1 = auxState({ sevens: 4, chain: 3, mode: 'scoreAttack' })
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([s0], [[s1]])
    const display = internals298Of(scene).singleDisplay!

    expect(display.getTargetsString()).toBeNull()
    expect(display.getChainString()).toBeNull()

    scene.stepForward()
    expect(display.getTargetsString()).toBeNull()
    expect(display.getChainString()).toBe('03')

    scene.stepBack()
    expect(display.getTargetsString()).toBeNull()
    expect(display.getChainString()).toBeNull()
    scene.destroy()
  })

  it('R298-04: chainCount が 0 のステップへ進むと CHAIN は隠れる (前ステップの値が残らない)', () => {
    const s0 = auxState({ sevens: 1, chain: 1 })
    const s1 = auxState({ sevens: 1, chain: 0 })
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([s0], [[s1]])
    const display = internals298Of(scene).singleDisplay!

    expect(display.getChainString()).toBe('01')
    scene.stepForward()
    expect(display.getChainString()).toBeNull()
    // QUOTA は chain と独立に残る。
    expect(display.getTargetsString()).toBe('01')
    scene.destroy()
  })

  it('R298-05: 対戦では P1 / P2 の各ユニットへ各プレイヤー自身の chain / targets が渡り (非対称ケース)、共有の時間表示器へは chain / targets の呼び出しが一切行かない', () => {
    // セッター呼び出しを実インスタンス単位で記録し、時間表示器が
    // 対象外であることを呼び出しレベルでも固定する。
    const chainSpy = vi.spyOn(NixieScoreDisplay.prototype, 'setChainCount')
    const targetsSpy = vi.spyOn(
      NixieScoreDisplay.prototype,
      'setRemainingTargets'
    )
    try {
      const p1s0 = auxState({ sevens: 2, chain: 2 })
      const p2s0 = auxState({ sevens: 1, chain: 0 })
      const p1s1 = auxState({ sevens: 0, chain: 0 })
      const p2s1 = auxState({ sevens: 3, chain: 3 })
      const scene = new ReplayScene({ onExit: vi.fn() })
      scene.setReplay([p1s0, p2s0], [[p1s1, p2s1]])
      const ints = internals298Of(scene)
      const p1 = ints.p1Display!
      const p2 = ints.p2Display!
      const time = ints.timeDisplay!
      expect(p1).not.toBeNull()
      expect(p2).not.toBeNull()
      expect(time).not.toBeNull()

      // ステップ 0: P1 は連鎖あり、P2 は連鎖なし (非対称)。
      expect(p1.getChainString()).toBe('02')
      expect(p1.getTargetsString()).toBe('02')
      expect(p2.getChainString()).toBeNull()
      expect(p2.getTargetsString()).toBe('01')
      expect(time.getChainString()).toBeNull()
      expect(time.getTargetsString()).toBeNull()

      scene.stepForward()
      // ステップ 1: 非対称が入れ替わる。
      expect(p1.getChainString()).toBeNull()
      expect(p1.getTargetsString()).toBe('00')
      expect(p2.getChainString()).toBe('03')
      expect(p2.getTargetsString()).toBe('03')
      expect(time.getChainString()).toBeNull()
      expect(time.getTargetsString()).toBeNull()

      scene.stepBack()
      expect(p1.getChainString()).toBe('02')
      expect(p2.getChainString()).toBeNull()

      // 呼び出しレベル: P1 / P2 へは渡っているが、時間表示器へは
      // 一度も渡っていない (時間表示器は補助行を持たない)。
      expect(chainSpy.mock.instances).toContain(p1)
      expect(chainSpy.mock.instances).toContain(p2)
      expect(targetsSpy.mock.instances).toContain(p1)
      expect(targetsSpy.mock.instances).toContain(p2)
      expect(chainSpy.mock.instances).not.toContain(time)
      expect(targetsSpy.mock.instances).not.toContain(time)
      scene.destroy()
    } finally {
      chainSpy.mockRestore()
      targetsSpy.mockRestore()
    }
  })
})

// ----------------------------------------------------------------------
// Issue #318: 棋譜ダウンロード行と手動ステップ移動の自動ポーズ。
// setReplay の第 3 引数 / コンストラクタの onKifuYaml でハンドラを
// 渡したリプレイだけ右下スタック最上段に「棋譜」行が出て、DL 操作は
// 再生状態に触らない。手動ステップ (画面行・キーボード共通) は
// 自動ポーズを伴い、その手に留まる。
// ----------------------------------------------------------------------

interface Replay318Internals {
  prevButton: ControlButton
  playPauseButton: ControlButton
  nextButton: ControlButton
}

const internals318Of = (s: ReplayScene): Replay318Internals =>
  s as unknown as Replay318Internals

describe('ReplayScene の棋譜DLと手動ステップ自動ポーズ (Issue #318)', () => {
  const scenes: ReplayScene[] = []

  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
    localStorage.clear()
  })

  function makeScene(opts: { onKifuYaml?: () => void } = {}): ReplayScene {
    const scene = new ReplayScene({ onExit: vi.fn(), ...opts })
    scenes.push(scene)
    return scene
  }

  /** 3 ステップのリプレイをセットする (ハンドラは任意)。 */
  function threeStepScene(onKifuYaml?: () => void): ReplayScene {
    const scene = makeScene()
    scene.setReplay(
      [stateWith(0)],
      [[stateWith(70)], [stateWith(140)]],
      onKifuYaml
    )
    return scene
  }

  function tapKifu(scene: ReplayScene): void {
    scene.kifuDownloadButton.text.emit('pointertap', stubPointerEvent)
  }

  it('P318-RP-01: ハンドラを渡すと棋譜行が表示され hasKifuDownload=true、ラベル ja「棋譜」が 1 つだけある', () => {
    const scene = threeStepScene(vi.fn())
    expect(scene.hasKifuDownload).toBe(true)
    expect(scene.kifuDownloadButton.container.visible).toBe(true)
    expect(scene.kifuDownloadButton.text.text).toBe('棋譜')
    const matches = collectTexts(scene).filter(t => t.text === '棋譜')
    expect(matches).toHaveLength(1)
    expect(matches[0]).toBe(scene.kifuDownloadButton.text)
  })

  it('P318-RP-02: 棋譜行のタップで onKifuYaml がちょうど 1 回呼ばれる', () => {
    const onKifuYaml = vi.fn()
    const scene = threeStepScene(onKifuYaml)
    tapKifu(scene)
    expect(onKifuYaml).toHaveBeenCalledTimes(1)
  })

  it('P318-RP-03: コンストラクタの onKifuYaml でも棋譜行が出て、タップで呼ばれる', () => {
    const onKifuYaml = vi.fn()
    const scene = makeScene({ onKifuYaml })
    expect(scene.hasKifuDownload).toBe(true)
    expect(scene.kifuDownloadButton.container.visible).toBe(true)
    expect(scene.kifuDownloadButton.text.text).toBe('棋譜')
    tapKifu(scene)
    expect(onKifuYaml).toHaveBeenCalledTimes(1)
  })

  it('P318-RP-04: 言語切替で棋譜行のラベルが 棋譜 ⇄ KIFU にその場で追随する', () => {
    const scene = threeStepScene(vi.fn())
    expect(scene.kifuDownloadButton.text.text).toBe('棋譜')
    setLanguage('en')
    expect(scene.kifuDownloadButton.text.text).toBe('KIFU')
    setLanguage('ja')
    expect(scene.kifuDownloadButton.text.text).toBe('棋譜')
  })

  it('P318-RP-05: 棋譜行つきスタックは 4 行 y=[57,147,207,267] で、下 3 行の y は 3 行時と不変 (Issue #354 で棋譜→前への境界だけ追加間隔、Issue #370 で +30px、棋譜行だけが上へずれる)', () => {
    const scene = threeStepScene(vi.fn())
    const ints = internals318Of(scene)
    const buttons = [
      scene.kifuDownloadButton,
      ints.prevButton,
      ints.playPauseButton,
      ints.nextButton,
    ]
    expect(buttons.map(b => b.text.text)).toEqual([
      '棋譜',
      '前へ',
      '一時停止',
      '次へ',
    ])
    expect(buttons.map(b => b.container.y)).toEqual([57, 147, 207, 267])
    for (const b of buttons) expect(b.container.x).toBe(392)
    const stack = replayControlsStack(VIEW_W, VIEW_H, 60, 4, {
      extraGapPx: KIFU_PREV_EXTRA_GAP_PX,
      extraGapBeforeIndex: 1,
    })
    expect(buttons.map(b => b.container.y)).toEqual(stack.rowCenterYs)
  })

  it('P318-RP-06: 棋譜行は 50px・共有クリック可能スタイルで、eventMode static / cursor pointer / anchor (1, 0.5) / hitArea はスロット全体 (140×60)', () => {
    const scene = threeStepScene(vi.fn())
    const ints = internals318Of(scene)
    const kifu = scene.kifuDownloadButton
    expect(kifu.slotWidthPx).toBe(140)
    expect(kifu.text.style.fontSize).toBe(OPERABLE_FONT_SIZE_PX)
    expect(kifu.text.style.fontSize).toBe(50)
    // 他の操作行とスタイル実体を共有する (factory の共有)。
    expect(kifu.text.style).toBe(ints.prevButton.text.style)
    expect(kifu.text.style).toBe(kifu.baseStyle)
    expect(kifu.baseStyle.fontSize).toBe(50)
    expect(kifu.hoverStyle.fontSize).toBe(50)
    expect(kifu.text.eventMode).toBe('static')
    expect(kifu.text.cursor).toBe('pointer')
    expect(kifu.text.anchor.x).toBe(1)
    expect(kifu.text.anchor.y).toBe(0.5)
    expect(kifu.text.hitArea).toEqual(new Rectangle(-140, -30, 140, 60))
    // hover 往復で hover / base の対が切り替わり、サイズは 50px のまま。
    kifu.text.emit('pointerover', {} as FederatedPointerEvent)
    expect(kifu.text.style).toBe(kifu.hoverStyle)
    expect(kifu.text.style.fontSize).toBe(50)
    kifu.text.emit('pointerout', {} as FederatedPointerEvent)
    expect(kifu.text.style).toBe(kifu.baseStyle)
  })

  it('P318-RP-07: 対戦リプレイでは一時停止行が 26px 例外、棋譜行は #317 波及で 45px 例外、前へ / 次へは 41px 例外になる', () => {
    const scene = makeScene()
    scene.setReplay(
      [stateWith(0), stateWith(0)],
      [[stateWith(10), stateWith(20)]],
      vi.fn()
    )
    const ints = internals318Of(scene)
    expect(ints.playPauseButton.text.style.fontSize).toBe(26)
    expect(scene.kifuDownloadButton.text.style.fontSize).toBe(45)
    expect(scene.kifuDownloadButton.baseStyle.fontSize).toBe(45)
    expect(scene.kifuDownloadButton.hoverStyle.fontSize).toBe(45)
    expect(ints.prevButton.text.style.fontSize).toBe(41)
    expect(ints.nextButton.text.style.fontSize).toBe(41)
    // hover 往復でも棋譜行は 45px の例外対のまま。
    scene.kifuDownloadButton.text.emit(
      'pointerover',
      {} as FederatedPointerEvent
    )
    expect(scene.kifuDownloadButton.text.style).toBe(
      scene.kifuDownloadButton.hoverStyle
    )
    expect(scene.kifuDownloadButton.text.style.fontSize).toBe(45)
    scene.kifuDownloadButton.text.emit(
      'pointerout',
      {} as FederatedPointerEvent
    )
    expect(scene.kifuDownloadButton.text.style).toBe(
      scene.kifuDownloadButton.baseStyle
    )
  })

  it('P318-RP-08: ハンドラ A → B で setReplay し直すと、タップで B のみが呼ばれる', () => {
    const handlerA = vi.fn()
    const handlerB = vi.fn()
    const scene = threeStepScene(handlerA)
    scene.setReplay(
      [stateWith(0)],
      [[stateWith(70)], [stateWith(140)]],
      handlerB
    )
    expect(scene.hasKifuDownload).toBe(true)
    tapKifu(scene)
    expect(handlerB).toHaveBeenCalledTimes(1)
    expect(handlerA).not.toHaveBeenCalled()
  })

  it('P318-RP-09: ハンドラ無し → 有りで setReplay し直すと棋譜行が現れる', () => {
    const onKifuYaml = vi.fn()
    const scene = threeStepScene()
    expect(scene.hasKifuDownload).toBe(false)
    expect(scene.kifuDownloadButton.container.visible).toBe(false)
    scene.setReplay(
      [stateWith(0)],
      [[stateWith(70)], [stateWith(140)]],
      onKifuYaml
    )
    expect(scene.hasKifuDownload).toBe(true)
    expect(scene.kifuDownloadButton.container.visible).toBe(true)
    // Issue #354: 棋譜行は棋譜→前への追加間隔ぶん (Issue #370 で
    // 30px) 上の 57。
    expect(scene.kifuDownloadButton.container.y).toBe(57)
    tapKifu(scene)
    expect(onKifuYaml).toHaveBeenCalledTimes(1)
  })

  it('P318-RP-10: 再生中の棋譜DLはポーズせずステップも不変で、その後の update(INTERVAL) で 1 手進む', () => {
    const onKifuYaml = vi.fn()
    const scene = threeStepScene(onKifuYaml)
    expect(scene.isPaused).toBe(false)
    expect(scene.currentStep).toBe(0)
    tapKifu(scene)
    expect(onKifuYaml).toHaveBeenCalledTimes(1)
    expect(scene.isPaused).toBe(false)
    expect(scene.currentStep).toBe(0)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(1)
    expect(scene.isPaused).toBe(false)
  })

  it('P318-RP-11: ポーズ中の棋譜DLはポーズを解除しない', () => {
    const onKifuYaml = vi.fn()
    const scene = threeStepScene(onKifuYaml)
    scene.togglePlayPause()
    expect(scene.isPaused).toBe(true)
    tapKifu(scene)
    expect(onKifuYaml).toHaveBeenCalledTimes(1)
    expect(scene.isPaused).toBe(true)
    expect(scene.currentStep).toBe(0)
    scene.update(100_000)
    expect(scene.currentStep).toBe(0)
  })

  it('P318-RP-12: 再生中の stepForward は自動ポーズし、大きな update でもその手に留まる', () => {
    const scene = threeStepScene()
    expect(scene.isPaused).toBe(false)
    scene.stepForward()
    expect(scene.currentStep).toBe(1)
    expect(scene.isPaused).toBe(true)
    scene.update(100_000)
    expect(scene.currentStep).toBe(1)
  })

  it('P318-RP-13: 再生中の stepBack も自動ポーズし、大きな update でもその手に留まる', () => {
    const scene = threeStepScene()
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(1)
    expect(scene.isPaused).toBe(false)
    scene.stepBack()
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(true)
    scene.update(100_000)
    expect(scene.currentStep).toBe(0)
  })

  it('P318-RP-14: 手動ステップの自動ポーズで一時停止行のラベルが「再生」になる', () => {
    const scene = threeStepScene()
    const ints = internals318Of(scene)
    expect(ints.playPauseButton.text.text).toBe('一時停止')
    scene.stepForward()
    expect(scene.isPaused).toBe(true)
    expect(ints.playPauseButton.text.text).toBe('再生')
    expect(findControl(scene, '再生')).toBe(ints.playPauseButton.text)
    expect(collectTexts(scene).some(t => t.text === '一時停止')).toBe(false)
  })

  it('P318-RP-15: ポーズ中の手動ステップでも手が動き、ポーズは維持される', () => {
    const scene = threeStepScene()
    scene.togglePlayPause()
    expect(scene.isPaused).toBe(true)
    scene.stepForward()
    expect(scene.currentStep).toBe(1)
    expect(scene.isPaused).toBe(true)
    scene.stepBack()
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(true)
    scene.update(100_000)
    expect(scene.currentStep).toBe(0)
  })

  it('P318-RP-16: stepForward の自動ポーズでも自動送りの蓄積がリセットされる (再開後の 400ms では進まない)', () => {
    const scene = threeStepScene()
    scene.update(400)
    expect(scene.currentStep).toBe(0)
    scene.stepForward()
    expect(scene.currentStep).toBe(1)
    expect(scene.isPaused).toBe(true)
    scene.togglePlayPause()
    scene.update(400)
    expect(scene.currentStep).toBe(1)
    scene.update(400)
    expect(scene.currentStep).toBe(2)
  })

  it('P318-RP-17: 自動送りではポーズがかからず末尾まで進み、末尾でもポーズしない', () => {
    const scene = threeStepScene()
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(1)
    expect(scene.isPaused).toBe(false)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(2)
    expect(scene.isPaused).toBe(false)
    scene.update(REPLAY_STEP_INTERVAL_MS * 3)
    expect(scene.currentStep).toBe(2)
    expect(scene.isPaused).toBe(false)
  })

  it('P318-RP-18: キーボード right / confirm でも自動ポーズし、その手に留まる', () => {
    const scene = threeStepScene()
    const fake = fakeKeyboard()
    const unsub = scene.attachInputs(fake.keyboard)
    fake.dispatch('right')
    expect(scene.currentStep).toBe(1)
    expect(scene.isPaused).toBe(true)
    scene.update(100_000)
    expect(scene.currentStep).toBe(1)
    scene.togglePlayPause()
    expect(scene.isPaused).toBe(false)
    fake.dispatch('confirm')
    expect(scene.currentStep).toBe(2)
    expect(scene.isPaused).toBe(true)
    scene.update(100_000)
    expect(scene.currentStep).toBe(2)
    unsub()
  })

  it('P318-RP-19: キーボード left / select4 でも自動ポーズし、その手に留まる', () => {
    const scene = threeStepScene()
    const fake = fakeKeyboard()
    const unsub = scene.attachInputs(fake.keyboard)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(2)
    expect(scene.isPaused).toBe(false)
    fake.dispatch('left')
    expect(scene.currentStep).toBe(1)
    expect(scene.isPaused).toBe(true)
    scene.update(100_000)
    expect(scene.currentStep).toBe(1)
    scene.togglePlayPause()
    expect(scene.isPaused).toBe(false)
    fake.dispatch('select4')
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(true)
    scene.update(100_000)
    expect(scene.currentStep).toBe(0)
    unsub()
  })

  it('P318-RP-20: 画面行 (次へ / 前へ) のタップでも自動ポーズし、その手に留まる', () => {
    const scene = threeStepScene()
    findControl(scene, '次へ').emit('pointertap', stubPointerEvent)
    expect(scene.currentStep).toBe(1)
    expect(scene.isPaused).toBe(true)
    scene.update(100_000)
    expect(scene.currentStep).toBe(1)
    scene.togglePlayPause()
    expect(scene.isPaused).toBe(false)
    findControl(scene, '前へ').emit('pointertap', stubPointerEvent)
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(true)
    scene.update(100_000)
    expect(scene.currentStep).toBe(0)
  })

  it('N318-RP-01: ハンドラ未指定では hasKifuDownload=false・棋譜行は不可視・スタックは 3 行 y=[147,207,267]', () => {
    const scene = threeStepScene()
    expect(scene.hasKifuDownload).toBe(false)
    expect(scene.kifuDownloadButton.container.visible).toBe(false)
    // 棋譜行の Text 自体は常駐するが、その親コンテナが不可視である
    // ため画面には出ない (行の不可視は container.visible が担う)。
    const kifuTexts = collectTexts(scene).filter(t => t.text === '棋譜')
    expect(kifuTexts).toHaveLength(1)
    expect(kifuTexts[0].parent?.visible).toBe(false)
    const ints = internals318Of(scene)
    const buttons = [ints.prevButton, ints.playPauseButton, ints.nextButton]
    expect(buttons.map(b => b.container.y)).toEqual([147, 207, 267])
    for (const b of buttons) expect(b.container.x).toBe(392)
  })

  it('N318-RP-02: ハンドラ付き → 無しで setReplay し直すと棋譜行が消え、前対局の棋譜ハンドラは残らない', () => {
    const handlerA = vi.fn()
    const scene = threeStepScene(handlerA)
    expect(scene.hasKifuDownload).toBe(true)
    scene.setReplay([stateWith(0)], [[stateWith(70)], [stateWith(140)]])
    expect(scene.hasKifuDownload).toBe(false)
    expect(scene.kifuDownloadButton.container.visible).toBe(false)
    const ints = internals318Of(scene)
    expect(
      [ints.prevButton, ints.playPauseButton, ints.nextButton].map(
        b => b.container.y
      )
    ).toEqual([147, 207, 267])
    tapKifu(scene)
    expect(handlerA).not.toHaveBeenCalled()
  })

  it('N318-RP-03: コンストラクタのハンドラも setReplay の省略で解除される', () => {
    const onKifuYaml = vi.fn()
    const scene = makeScene({ onKifuYaml })
    expect(scene.hasKifuDownload).toBe(true)
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    expect(scene.hasKifuDownload).toBe(false)
    expect(scene.kifuDownloadButton.container.visible).toBe(false)
    tapKifu(scene)
    expect(onKifuYaml).not.toHaveBeenCalled()
  })

  it('N318-RP-04: 先頭および末尾ステップで棋譜行をタップしてもステップ・ポーズ状態は変わらず、ハンドラは呼ばれる', () => {
    const onKifuYaml = vi.fn()
    const scene = threeStepScene(onKifuYaml)
    // 先頭 (ステップ 0、再生中): タップしても手もポーズ状態も不変。
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(false)
    tapKifu(scene)
    expect(onKifuYaml).toHaveBeenCalledTimes(1)
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(false)
    // 末尾 (ステップ 2、再生中) へ自動送りで進めてからも同じ。
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(2)
    expect(scene.isPaused).toBe(false)
    tapKifu(scene)
    expect(onKifuYaml).toHaveBeenCalledTimes(2)
    expect(scene.currentStep).toBe(2)
    expect(scene.isPaused).toBe(false)
    // 末尾でポーズ中でも、タップはポーズを解除しない。
    scene.togglePlayPause()
    expect(scene.isPaused).toBe(true)
    tapKifu(scene)
    expect(onKifuYaml).toHaveBeenCalledTimes(3)
    expect(scene.currentStep).toBe(2)
    expect(scene.isPaused).toBe(true)
  })

  it('N318-RP-05: 先頭で stepBack しても手は 0 のまま自動ポーズする', () => {
    const scene = threeStepScene()
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(false)
    scene.stepBack()
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(true)
    scene.update(100_000)
    expect(scene.currentStep).toBe(0)
  })

  it('N318-RP-06: 末尾で stepForward しても手は末尾のまま自動ポーズする', () => {
    const scene = threeStepScene()
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(2)
    expect(scene.isPaused).toBe(false)
    scene.stepForward()
    expect(scene.currentStep).toBe(2)
    expect(scene.isPaused).toBe(true)
    scene.update(100_000)
    expect(scene.currentStep).toBe(2)
  })
})

// ----------------------------------------------------------------------
// Issue #346: ハイライト一覧とクリップ書き出し (RP346-*)
// ----------------------------------------------------------------------

import {
  clipFilename,
  formatHighlightTime,
  highlightRowLabel,
  type ReplayGifRecorderLike,
  type ReplayHighlight,
} from './ReplayScene'
import type { BackButton } from './BackButton'

const downloadBlobFileSpy = vi.hoisted(() => vi.fn())
vi.mock('../kifu/download', async importOriginal => {
  const actual = await importOriginal<typeof import('../kifu/download')>()
  return { ...actual, downloadBlobFile: downloadBlobFileSpy }
})

interface Scene346Internals {
  prevButton: ControlButton
  playPauseButton: ControlButton
  nextButton: ControlButton
  kifuButton: ControlButton
  panelPrevButton: ControlButton
  panelNextButton: ControlButton
  panelNoneText: Text
  highlightPanel: Container
}
const internals346Of = (s: ReplayScene): Scene346Internals =>
  s as unknown as Scene346Internals

function hlOf(partial: Partial<ReplayHighlight> = {}): ReplayHighlight {
  return {
    kind: 'chain',
    moveIndex: 0,
    stepIndex: 1,
    player: 0,
    chainLevel: 3,
    elapsedMs: 0,
    ...partial,
  }
}

interface FakeClipRecorder346 {
  start: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
  extension: string
}

function fakeRecorder346(
  overrides: Partial<FakeClipRecorder346> = {}
): FakeClipRecorder346 {
  return {
    start: vi.fn(() => true),
    stop: vi.fn(async () => new Blob(['gif'], { type: 'image/gif' })),
    extension: 'gif',
    ...overrides,
  }
}

/** 初期局面 + (count-1) 手のスナップショットを持つステップ列。 */
function steps346(count: number): GameState[][] {
  return Array.from({ length: count - 1 }, (_, i) => [stateWith((i + 1) * 10)])
}

function tapBackButton346(btn: BackButton): void {
  const text = btn.children.find(c => c instanceof Text) as Text
  text.emit('pointertap', stubPointerEvent)
}

async function flushAsync346(): Promise<void> {
  await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 0))
  await Promise.resolve()
}

describe('ReplayScene ハイライト導線 (Issue #346)', () => {
  beforeEach(() => {
    setLanguage('ja')
    downloadBlobFileSpy.mockClear()
  })
  afterEach(() => {
    setLanguage('ja')
  })

  it('RP346-01: extras 未指定ではハイライト行が出ず hasHighlights=false、スタックは従来通り', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([stateWith(0)], steps346(3), vi.fn())
    expect(scene.hasHighlights).toBe(false)
    expect(scene.highlightsButton.container.visible).toBe(false)
    const ints = internals346Of(scene)
    expect(ints.prevButton.container.visible).toBe(true)
    expect(ints.playPauseButton.container.visible).toBe(true)
    expect(ints.nextButton.container.visible).toBe(true)
    scene.destroy()
  })

  it('RP346-02: highlights=[] では行が出て、開くとハイライトなし行だけ・ページ送り行なし', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([stateWith(0)], steps346(3), undefined, undefined, {
      highlights: [],
    })
    expect(scene.hasHighlights).toBe(true)
    expect(scene.highlightsButton.container.visible).toBe(true)
    scene.openHighlightPanel()
    expect(scene.isHighlightPanelOpen).toBe(true)
    const ints = internals346Of(scene)
    expect(ints.panelNoneText.visible).toBe(true)
    expect(ints.panelNoneText.text).toBe('ハイライトなし')
    for (const row of scene.highlightPanelButtons) {
      expect(row.container.visible).toBe(false)
    }
    expect(ints.panelPrevButton.container.visible).toBe(false)
    expect(ints.panelNextButton.container.visible).toBe(false)
    scene.destroy()
  })

  it('RP346-03: setReplay し直すと前対局のハイライトは残らない', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([stateWith(0)], steps346(3), undefined, undefined, {
      highlights: [hlOf()],
    })
    expect(scene.hasHighlights).toBe(true)
    scene.setReplay([stateWith(0)], steps346(3))
    expect(scene.hasHighlights).toBe(false)
    expect(scene.currentHighlights).toBeNull()
    expect(scene.highlightsButton.container.visible).toBe(false)
    scene.destroy()
  })

  it('RP346-04: ハイライト行は最上段に 1 行増え、既存行の y は不変', () => {
    const plain = new ReplayScene({ onExit: vi.fn() })
    plain.setReplay([stateWith(0)], steps346(3), vi.fn())
    const withHl = new ReplayScene({ onExit: vi.fn() })
    withHl.setReplay([stateWith(0)], steps346(3), vi.fn(), undefined, {
      highlights: [hlOf()],
    })
    const a = internals346Of(plain)
    const b = internals346Of(withHl)
    expect(b.prevButton.container.y).toBe(a.prevButton.container.y)
    expect(b.playPauseButton.container.y).toBe(a.playPauseButton.container.y)
    expect(b.nextButton.container.y).toBe(a.nextButton.container.y)
    expect(b.kifuButton.container.y).toBe(a.kifuButton.container.y)
    // ハイライト行は棋譜行の 1 行 (60px) 上。
    expect(withHl.highlightsButton.container.y).toBe(
      a.kifuButton.container.y - 60
    )
    expect(withHl.highlightsButton.container.x).toBe(a.kifuButton.container.x)
    plain.destroy()
    withHl.destroy()
  })

  it('RP346-05: シングルではハイライト行 50px、対戦では 17px 例外、対戦→シングルで 50px へ戻る', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([stateWith(0)], steps346(3), undefined, undefined, {
      highlights: [hlOf()],
    })
    expect(scene.highlightsButton.baseStyle.fontSize).toBe(
      OPERABLE_FONT_SIZE_PX
    )
    expect(scene.highlightsButton.baseStyle.fontSize).toBe(50)
    scene.setReplay(
      [stateWith(0), stateWith(0)],
      [[stateWith(10), stateWith(20)]],
      undefined,
      undefined,
      { highlights: [hlOf()] }
    )
    expect(scene.highlightsButton.baseStyle.fontSize).toBe(17)
    scene.setReplay([stateWith(0)], steps346(3), undefined, undefined, {
      highlights: [hlOf()],
    })
    expect(scene.highlightsButton.baseStyle.fontSize).toBe(50)
    scene.destroy()
  })

  function panelScene(count: number) {
    const highlights = Array.from({ length: count }, (_, i) =>
      hlOf({ moveIndex: i, stepIndex: i + 1, elapsedMs: i * 1000 })
    )
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([stateWith(0)], steps346(count + 2), undefined, undefined, {
      highlights,
    })
    return { scene, highlights }
  }

  it('RP346-06: パネルを開くと page=0 で先頭 5 件、6 件目以降の行は隠れる', () => {
    const { scene, highlights } = panelScene(7)
    scene.openHighlightPanel()
    expect(scene.highlightPanelPageIndex).toBe(0)
    const labels = highlights.map(h => highlightRowLabel(h, false))
    scene.highlightPanelButtons.forEach((row, i) => {
      expect(row.container.visible).toBe(true)
      expect(row.text.text).toBe(labels[i])
    })
    const shown = scene.highlightPanelButtons.map(r => r.text.text)
    expect(shown).not.toContain(labels[5])
    expect(shown).not.toContain(labels[6])
    scene.destroy()
  })

  it('RP346-07: 6 件では次ページ行が出て次ページは残り 1 件、前ページで戻れる', () => {
    const { scene, highlights } = panelScene(6)
    const ints = internals346Of(scene)
    scene.openHighlightPanel()
    expect(ints.panelNextButton.container.visible).toBe(true)
    expect(ints.panelPrevButton.container.visible).toBe(false)
    ints.panelNextButton.text.emit('pointertap', stubPointerEvent)
    expect(scene.highlightPanelPageIndex).toBe(1)
    expect(scene.highlightPanelButtons[0].container.visible).toBe(true)
    expect(scene.highlightPanelButtons[0].text.text).toBe(
      highlightRowLabel(highlights[5], false)
    )
    for (let i = 1; i < 5; i++) {
      expect(scene.highlightPanelButtons[i].container.visible).toBe(false)
    }
    expect(ints.panelPrevButton.container.visible).toBe(true)
    expect(ints.panelNextButton.container.visible).toBe(false)
    ints.panelPrevButton.text.emit('pointertap', stubPointerEvent)
    expect(scene.highlightPanelPageIndex).toBe(0)
    scene.destroy()
  })

  it('RP346-08: ページ送りは先頭・末尾でクランプ (5→1ページ / 6→2 / 10→2 / 11→3)', () => {
    // ページ数の内訳は行の出し分けで観測する: 5 件=送り行なし、
    // 11 件=次々ページまで進める。
    const five = panelScene(5)
    five.scene.openHighlightPanel()
    const fiveInts = internals346Of(five.scene)
    expect(fiveInts.panelNextButton.container.visible).toBe(false)
    fiveInts.panelPrevButton.text.emit('pointertap', stubPointerEvent)
    expect(five.scene.highlightPanelPageIndex).toBe(0)
    five.scene.destroy()

    const { scene } = panelScene(11)
    const ints = internals346Of(scene)
    scene.openHighlightPanel()
    ints.panelNextButton.text.emit('pointertap', stubPointerEvent)
    expect(scene.highlightPanelPageIndex).toBe(1)
    ints.panelNextButton.text.emit('pointertap', stubPointerEvent)
    expect(scene.highlightPanelPageIndex).toBe(2)
    // 末尾でさらに次へを押しても進まない。
    ints.panelNextButton.text.emit('pointertap', stubPointerEvent)
    expect(scene.highlightPanelPageIndex).toBe(2)
    ints.panelPrevButton.text.emit('pointertap', stubPointerEvent)
    ints.panelPrevButton.text.emit('pointertap', stubPointerEvent)
    expect(scene.highlightPanelPageIndex).toBe(0)
    ints.panelPrevButton.text.emit('pointertap', stubPointerEvent)
    expect(scene.highlightPanelPageIndex).toBe(0)
    scene.destroy()

    const ten = panelScene(10)
    ten.scene.openHighlightPanel()
    const tenInts = internals346Of(ten.scene)
    tenInts.panelNextButton.text.emit('pointertap', stubPointerEvent)
    expect(ten.scene.highlightPanelPageIndex).toBe(1)
    tenInts.panelNextButton.text.emit('pointertap', stubPointerEvent)
    expect(ten.scene.highlightPanelPageIndex).toBe(1)
    ten.scene.destroy()
  })

  it('RP346-09: パネルを閉じて開き直すとページは 0 に戻る', () => {
    const { scene } = panelScene(6)
    const ints = internals346Of(scene)
    scene.openHighlightPanel()
    ints.panelNextButton.text.emit('pointertap', stubPointerEvent)
    expect(scene.highlightPanelPageIndex).toBe(1)
    scene.closeHighlightPanel()
    scene.openHighlightPanel()
    expect(scene.highlightPanelPageIndex).toBe(0)
    scene.destroy()
  })

  it('RP346-10: パネル表示中は stepForward/stepBack/togglePlayPause/棋譜行/終了が効かず、update でも自動送りしない', () => {
    const onExit = vi.fn()
    const onKifuYaml = vi.fn()
    const scene = new ReplayScene({ onExit })
    scene.setReplay([stateWith(0)], steps346(4), onKifuYaml, undefined, {
      highlights: [hlOf()],
    })
    scene.openHighlightPanel()
    scene.stepForward()
    scene.stepBack()
    scene.togglePlayPause()
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(false)
    internals346Of(scene).kifuButton.text.emit('pointertap', stubPointerEvent)
    expect(onKifuYaml).not.toHaveBeenCalled()
    tapBackButton346(scene.backButton)
    expect(onExit).not.toHaveBeenCalled()
    scene.update(5000)
    expect(scene.currentStep).toBe(0)
    scene.destroy()
  })

  it('RP346-11: パネル表示中は Esc だけがパネルを閉じ、他のキーは効かない', () => {
    const onExit = vi.fn()
    const scene = new ReplayScene({ onExit })
    scene.setReplay([stateWith(0)], steps346(4), undefined, undefined, {
      highlights: [hlOf()],
    })
    const fake = fakeKeyboard()
    const unsub = scene.attachInputs(fake.keyboard)
    scene.openHighlightPanel()
    fake.dispatch('right')
    fake.dispatch('left')
    fake.dispatch('confirm')
    expect(scene.currentStep).toBe(0)
    expect(scene.isHighlightPanelOpen).toBe(true)
    expect(onExit).not.toHaveBeenCalled()
    fake.dispatch('cancel')
    expect(scene.isHighlightPanelOpen).toBe(false)
    expect(onExit).not.toHaveBeenCalled()
    unsub()
    scene.destroy()
  })

  it('RP346-12: 左上もどるでパネルが閉じ、再生状態は開く前と変わらない', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([stateWith(0)], steps346(4), undefined, undefined, {
      highlights: [hlOf()],
    })
    scene.stepForward()
    expect(scene.currentStep).toBe(1)
    expect(scene.isPaused).toBe(true)
    scene.openHighlightPanel()
    tapBackButton346(scene.highlightPanelCloseButton)
    expect(scene.isHighlightPanelOpen).toBe(false)
    expect(scene.currentStep).toBe(1)
    expect(scene.isPaused).toBe(true)
    scene.destroy()
  })

  it('RP346-13: 空きスロット (行データ null) のタップは no-op', () => {
    const { scene } = panelScene(2)
    scene.openHighlightPanel()
    scene.highlightPanelButtons[3].text.emit('pointertap', stubPointerEvent)
    expect(scene.isHighlightPanelOpen).toBe(true)
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(false)
    scene.destroy()
  })

  it('RP346-14: 録画器なしで選ぶとその stepIndex へシークして一時停止し、パネルが閉じる', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([stateWith(0)], steps346(6), undefined, undefined, {
      highlights: [hlOf({ stepIndex: 3 })],
    })
    scene.openHighlightPanel()
    scene.selectHighlight(hlOf({ stepIndex: 3 }))
    expect(scene.currentStep).toBe(3)
    expect(scene.isPaused).toBe(true)
    expect(scene.isHighlightPanelOpen).toBe(false)
    scene.destroy()
  })

  it('RP346-55: パネル行と全部シェア行の判定幅は下限 640 (受入再実測で 620 から引き上げ)', () => {
    const { scene } = panelScene(2)
    scene.openHighlightPanel()
    for (const b of scene.highlightPanelButtons) {
      expect(b.slotWidthPx).toBe(640)
      expect(b.text.hitArea).toEqual(new Rectangle(-640, -30, 640, 60))
    }
    const shareAll = scene.highlightPanelShareAllButton
    expect(shareAll.slotWidthPx).toBe(640)
    expect(shareAll.text.hitArea).toEqual(new Rectangle(-640, -30, 640, 60))
    scene.destroy()
  })

  it('RP346-15: 録画器なしで stepIndex が末尾を超える場合は末尾へクランプ', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([stateWith(0)], steps346(6), undefined, undefined, {
      highlights: [hlOf({ stepIndex: 99 })],
    })
    scene.selectHighlight(hlOf({ stepIndex: 99 }))
    expect(scene.currentStep).toBe(scene.stepCount - 1)
    expect(scene.isPaused).toBe(true)
    scene.destroy()
  })

  function recordingScene(
    recorder: FakeClipRecorder346,
    hl: ReplayHighlight,
    onKifuYaml?: () => void
  ) {
    const scene = new ReplayScene({
      onExit: vi.fn(),
      clipRecorder: recorder as unknown as ReplayGifRecorderLike,
    })
    scene.setReplay([stateWith(0)], steps346(12), onKifuYaml, undefined, {
      highlights: [hl],
    })
    return scene
  }

  it('RP346-16a: 録画開始ステップは stepIndex 2 → 0', () => {
    const recorder = fakeRecorder346()
    const scene = recordingScene(recorder, hlOf({ stepIndex: 2 }))
    scene.selectHighlight(hlOf({ stepIndex: 2 }))
    expect(scene.isRecordingClip).toBe(true)
    expect(scene.currentStep).toBe(0)
    scene.destroy()
  })

  it('RP346-16b: 録画開始ステップは stepIndex 3 → 0', () => {
    const recorder = fakeRecorder346()
    const scene = recordingScene(recorder, hlOf({ stepIndex: 3 }))
    scene.selectHighlight(hlOf({ stepIndex: 3 }))
    expect(scene.currentStep).toBe(0)
    scene.destroy()
  })

  it('RP346-16c: 録画開始ステップは stepIndex 4 → 1', () => {
    const recorder = fakeRecorder346()
    const scene = recordingScene(recorder, hlOf({ stepIndex: 4 }))
    scene.selectHighlight(hlOf({ stepIndex: 4 }))
    expect(scene.currentStep).toBe(1)
    scene.destroy()
  })

  it('RP346-17a: 録画終了ステップは stepIndex+5 が last-1 のとき その値 (10)', () => {
    const recorder = fakeRecorder346()
    const scene = recordingScene(recorder, hlOf({ stepIndex: 5 }))
    scene.selectHighlight(hlOf({ stepIndex: 5 }))
    expect(scene.currentStep).toBe(2)
    for (let i = 0; i < 8; i++) scene.update(800)
    expect(scene.currentStep).toBe(10)
    expect(scene.isRecordingClip).toBe(true)
    expect(recorder.stop).not.toHaveBeenCalled()
    scene.destroy()
  })

  it('RP346-17b: 録画終了ステップは stepIndex+5 = last のとき last (11)', () => {
    const recorder = fakeRecorder346()
    const scene = recordingScene(recorder, hlOf({ stepIndex: 6 }))
    scene.selectHighlight(hlOf({ stepIndex: 6 }))
    expect(scene.currentStep).toBe(3)
    for (let i = 0; i < 8; i++) scene.update(800)
    expect(scene.currentStep).toBe(11)
    expect(scene.isRecordingClip).toBe(true)
    expect(recorder.stop).not.toHaveBeenCalled()
    scene.destroy()
  })

  it('RP346-17c: 録画終了ステップは stepIndex+5 が last+1 なら last へクランプ (11)', () => {
    const recorder = fakeRecorder346()
    const scene = recordingScene(recorder, hlOf({ stepIndex: 7 }))
    scene.selectHighlight(hlOf({ stepIndex: 7 }))
    expect(scene.currentStep).toBe(4)
    for (let i = 0; i < 7; i++) scene.update(800)
    expect(scene.currentStep).toBe(11)
    expect(scene.isRecordingClip).toBe(true)
    expect(recorder.stop).not.toHaveBeenCalled()
    scene.destroy()
  })

  it('RP346-18: 録画中は isRecordingClip=true・行が「録画中」ラベルになり、ステップ/一時停止/ハイライト行/棋譜行/終了/キーボードが効かない', () => {
    const onExit = vi.fn()
    const onKifuYaml = vi.fn()
    const recorder = fakeRecorder346()
    const scene = new ReplayScene({
      onExit,
      clipRecorder: recorder as unknown as ReplayGifRecorderLike,
    })
    scene.setReplay([stateWith(0)], steps346(12), onKifuYaml, undefined, {
      highlights: [hlOf({ stepIndex: 5 })],
    })
    const fake = fakeKeyboard()
    const unsub = scene.attachInputs(fake.keyboard)
    scene.selectHighlight(hlOf({ stepIndex: 5 }))
    expect(scene.isRecordingClip).toBe(true)
    expect(scene.highlightsButton.text.text).toBe('ハイライト作成中')
    expect(scene.currentStep).toBe(2)
    scene.stepForward()
    scene.stepBack()
    scene.togglePlayPause()
    expect(scene.currentStep).toBe(2)
    expect(scene.isPaused).toBe(false)
    scene.highlightsButton.text.emit('pointertap', stubPointerEvent)
    expect(scene.isHighlightPanelOpen).toBe(false)
    internals346Of(scene).kifuButton.text.emit('pointertap', stubPointerEvent)
    expect(onKifuYaml).not.toHaveBeenCalled()
    tapBackButton346(scene.backButton)
    expect(onExit).not.toHaveBeenCalled()
    fake.dispatch('right')
    fake.dispatch('cancel')
    expect(scene.currentStep).toBe(2)
    expect(onExit).not.toHaveBeenCalled()
    unsub()
    scene.destroy()
  })

  it('RP346-19: 終了ステップ到達後 799ms では終わらず 800ms で stop が 1 回だけ呼ばれる', async () => {
    const recorder = fakeRecorder346()
    const scene = recordingScene(recorder, hlOf({ stepIndex: 5 }))
    scene.selectHighlight(hlOf({ stepIndex: 5 }))
    for (let i = 0; i < 8; i++) scene.update(800)
    expect(scene.currentStep).toBe(10)
    scene.update(799)
    expect(recorder.stop).not.toHaveBeenCalled()
    expect(scene.isRecordingClip).toBe(true)
    scene.update(1)
    expect(recorder.stop).toHaveBeenCalledTimes(1)
    await flushAsync346()
    scene.destroy()
  })

  it('RP346-20: 録画終了で downloadBlobFile が clipFilename の名前で 1 回呼ばれ、場面ステップ＋一時停止＋ラベル復帰', async () => {
    const blob = new Blob(['video'], { type: 'video/webm' })
    const recorder = fakeRecorder346({
      stop: vi.fn(async () => blob),
    })
    const hl = hlOf({ stepIndex: 5, elapsedMs: 65000 })
    const scene = recordingScene(recorder, hl)
    scene.selectHighlight(hl)
    for (let i = 0; i < 8; i++) scene.update(800)
    scene.update(800)
    await flushAsync346()
    expect(downloadBlobFileSpy).toHaveBeenCalledTimes(1)
    expect(downloadBlobFileSpy).toHaveBeenCalledWith(
      'amanuma-clip-chain-1m05s0.gif',
      blob
    )
    expect(scene.currentStep).toBe(5)
    expect(scene.isPaused).toBe(true)
    expect(scene.isRecordingClip).toBe(false)
    expect(scene.highlightsButton.text.text).toBe('ハイライト')
    scene.destroy()
  })

  it('RP346-21: stop が null → DL せず復帰する', async () => {
    const recorder = fakeRecorder346({
      stop: vi.fn(async () => null),
    })
    const hl = hlOf({ stepIndex: 5 })
    const scene = recordingScene(recorder, hl)
    scene.selectHighlight(hl)
    for (let i = 0; i < 8; i++) scene.update(800)
    scene.update(800)
    await flushAsync346()
    expect(downloadBlobFileSpy).not.toHaveBeenCalled()
    expect(scene.currentStep).toBe(5)
    expect(scene.isPaused).toBe(true)
    expect(scene.highlightsButton.text.text).toBe('ハイライト')
    scene.destroy()
  })

  it('RP346-22: stop が reject → 例外が漏れず復帰する', async () => {
    const recorder = fakeRecorder346({
      stop: vi.fn(async () => {
        throw new Error('stop failed')
      }),
    })
    const hl = hlOf({ stepIndex: 5 })
    const scene = recordingScene(recorder, hl)
    scene.selectHighlight(hl)
    for (let i = 0; i < 8; i++) scene.update(800)
    scene.update(800)
    await flushAsync346()
    expect(downloadBlobFileSpy).not.toHaveBeenCalled()
    expect(scene.currentStep).toBe(5)
    expect(scene.isPaused).toBe(true)
    expect(scene.highlightsButton.text.text).toBe('ハイライト')
    scene.destroy()
  })

  it('RP346-23: start が false → 録画状態に入らずシークのみフォールバック', () => {
    const recorder = fakeRecorder346({ start: vi.fn(() => false) })
    const hl = hlOf({ stepIndex: 5 })
    const scene = recordingScene(recorder, hl)
    scene.selectHighlight(hl)
    expect(scene.isRecordingClip).toBe(false)
    expect(scene.currentStep).toBe(5)
    expect(scene.isPaused).toBe(true)
    scene.destroy()
  })

  it('RP346-24: 録画中に selectHighlight / openHighlightPanel を呼んでも二重録画にならない', () => {
    const recorder = fakeRecorder346()
    const scene = recordingScene(recorder, hlOf({ stepIndex: 5 }))
    scene.selectHighlight(hlOf({ stepIndex: 5 }))
    expect(recorder.start).toHaveBeenCalledTimes(1)
    scene.selectHighlight(hlOf({ stepIndex: 8 }))
    scene.openHighlightPanel()
    expect(recorder.start).toHaveBeenCalledTimes(1)
    expect(scene.isHighlightPanelOpen).toBe(false)
    expect(scene.isRecordingClip).toBe(true)
    expect(scene.currentStep).toBe(2)
    scene.destroy()
  })

  it('RP346-25: steps が空のとき selectHighlight は no-op', () => {
    const recorder = fakeRecorder346()
    const scene = new ReplayScene({
      onExit: vi.fn(),
      clipRecorder: recorder as unknown as ReplayGifRecorderLike,
    })
    expect(() => scene.selectHighlight(hlOf({ stepIndex: 3 }))).not.toThrow()
    expect(scene.currentStep).toBe(0)
    expect(recorder.start).not.toHaveBeenCalled()
    scene.destroy()
  })

  it('RP346-30: 録画中に setReplay すると録画は破棄され、非同期の終了処理が新しいリプレイの状態を書き換えない (バグ疑い2)', async () => {
    let resolveStop!: (blob: Blob | null) => void
    const stopPromise = new Promise<Blob | null>(resolve => {
      resolveStop = resolve
    })
    const recorder = fakeRecorder346({ stop: vi.fn(() => stopPromise) })
    const hl = hlOf({ stepIndex: 5 })
    const scene = recordingScene(recorder, hl)
    scene.selectHighlight(hl)
    for (let i = 0; i < 8; i++) scene.update(800)
    // 終了ステップ到達 + 余韻経過で終了処理が開始され、stop の
    // 解決待ちになる。
    scene.update(800)
    expect(recorder.stop).toHaveBeenCalledTimes(1)
    // 終了処理の完了前に新しいリプレイへ切り替える。
    scene.setReplay([stateWith(0)], steps346(3))
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(false)
    resolveStop(new Blob(['video'], { type: 'video/webm' }))
    await flushAsync346()
    // 旧クリップの終了処理は新しいリプレイを書き換えない。
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(false)
    scene.destroy()
  })
})

describe('ReplayScene ハイライトのシェア導線 (Issue #346, RP346-33〜RP346-48)', () => {
  beforeEach(() => {
    setLanguage('ja')
    downloadBlobFileSpy.mockClear()
    clearNavigatorShare346()
  })
  afterEach(() => {
    setLanguage('ja')
    clearNavigatorShare346()
  })

  function clearNavigatorShare346(): void {
    const nav = window.navigator as unknown as {
      share?: unknown
      canShare?: unknown
    }
    delete nav.share
    delete nav.canShare
  }

  /** navigator.share / canShare を差し替え、スパイを返す。 */
  function installShareNav346(opts: {
    canShare: boolean
    shareImpl?: (data: { files?: File[] }) => Promise<void>
  }): {
    share: ReturnType<typeof vi.fn>
    canShare: ReturnType<typeof vi.fn>
  } {
    const share = vi.fn(opts.shareImpl ?? (async () => {}))
    const canShare = vi.fn(() => opts.canShare)
    const nav = window.navigator as unknown as {
      share?: unknown
      canShare?: unknown
    }
    nav.share = share
    nav.canShare = canShare
    return { share, canShare }
  }

  function clipScene346(
    recorder: FakeClipRecorder346,
    highlights: ReplayHighlight[],
    stepTotal = 12
  ): ReplayScene {
    const scene = new ReplayScene({
      onExit: vi.fn(),
      clipRecorder: recorder as unknown as ReplayGifRecorderLike,
    })
    scene.setReplay([stateWith(0)], steps346(stepTotal), undefined, undefined, {
      highlights,
    })
    return scene
  }

  /** 個別クリップ: stop が呼ばれるまで update し、終了処理を流す。 */
  async function finishSingleClip346(
    scene: ReplayScene,
    recorder: FakeClipRecorder346
  ): Promise<void> {
    for (let i = 0; i < 40 && recorder.stop.mock.calls.length === 0; i++) {
      scene.update(800)
    }
    await flushAsync346()
    await flushAsync346()
  }

  /** 一括作成: 録画が終わり一時停止へ復帰するまで update + flush を回す。 */
  async function driveBatch346(
    scene: ReplayScene,
    sampleLabel?: (label: string) => void
  ): Promise<void> {
    for (let i = 0; i < 600; i++) {
      if (!scene.isRecordingClip && scene.isPaused) return
      scene.update(800)
      await flushAsync346()
      if (scene.isRecordingClip) {
        sampleLabel?.(scene.highlightsButton.text.text)
      }
    }
    throw new Error('driveBatch346: 一括作成が終了しなかった')
  }

  async function bytesOf346(blob: Blob): Promise<Uint8Array> {
    if (typeof blob.arrayBuffer === 'function') {
      return new Uint8Array(await blob.arrayBuffer())
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () =>
        resolve(new Uint8Array(reader.result as ArrayBuffer))
      reader.onerror = () => reject(reader.error)
      reader.readAsArrayBuffer(blob)
    })
  }

  /** ZIP をローカルヘッダ列のオフセット辿りでパースする (署名走査はしない)。 */
  function parseZipEntries346(
    bytes: Uint8Array
  ): { name: string; data: Uint8Array }[] {
    const u16 = (off: number): number => bytes[off] | (bytes[off + 1] << 8)
    const u32 = (off: number): number =>
      (bytes[off] |
        (bytes[off + 1] << 8) |
        (bytes[off + 2] << 16) |
        (bytes[off + 3] << 24)) >>>
      0
    const entries: { name: string; data: Uint8Array }[] = []
    let pos = 0
    while (pos + 4 <= bytes.length && u32(pos) === 0x04034b50) {
      const nameLen = u16(pos + 26)
      const extraLen = u16(pos + 28)
      const size = u32(pos + 18)
      const name = new TextDecoder().decode(
        bytes.subarray(pos + 30, pos + 30 + nameLen)
      )
      const start = pos + 30 + nameLen + extraLen
      entries.push({ name, data: bytes.subarray(start, start + size) })
      pos = start + size
    }
    return entries
  }

  function batchHighlights346(): ReplayHighlight[] {
    return [3, 5, 7].map(s =>
      hlOf({ moveIndex: s - 1, stepIndex: s, elapsedMs: s * 800 })
    )
  }

  function sequentialRecorder346(): FakeClipRecorder346 {
    let n = 0
    return fakeRecorder346({
      stop: vi.fn(async () => new Blob([`gif-${++n}`], { type: 'image/gif' })),
    })
  }

  it('RP346-33: 個別 shared: share 1 回に clipFilename の File が渡り、download は呼ばれず、場面ステップ＋一時停止へ復帰する', async () => {
    const blob = new Blob(['GIFDATA-33'], { type: 'image/gif' })
    const recorder = fakeRecorder346({ stop: vi.fn(async () => blob) })
    const { share } = installShareNav346({ canShare: true })
    const hl = hlOf({ stepIndex: 5, elapsedMs: 65000 })
    const scene = clipScene346(recorder, [hl])
    scene.selectHighlight(hl)
    await finishSingleClip346(scene, recorder)
    expect(share).toHaveBeenCalledTimes(1)
    const files = share.mock.calls[0][0].files as File[]
    expect(files).toHaveLength(1)
    expect(files[0].name).toBe('amanuma-clip-chain-1m05s0.gif')
    expect(files[0].name).toBe(clipFilename(hl, 'gif'))
    expect(files[0].type).toBe('image/gif')
    expect(await bytesOf346(files[0])).toEqual(await bytesOf346(blob))
    expect(downloadBlobFileSpy).not.toHaveBeenCalled()
    expect(scene.currentStep).toBe(5)
    expect(scene.isPaused).toBe(true)
    expect(scene.isRecordingClip).toBe(false)
    scene.destroy()
  })

  it('RP346-34: 個別 cancelled: share が AbortError では download されず、例外も漏れず、復帰処理は通常どおり', async () => {
    const recorder = fakeRecorder346()
    const { share } = installShareNav346({
      canShare: true,
      shareImpl: async () => {
        throw new DOMException('aborted', 'AbortError')
      },
    })
    const hl = hlOf({ stepIndex: 5, elapsedMs: 65000 })
    const scene = clipScene346(recorder, [hl])
    scene.selectHighlight(hl)
    await finishSingleClip346(scene, recorder)
    expect(share).toHaveBeenCalledTimes(1)
    expect(downloadBlobFileSpy).not.toHaveBeenCalled()
    expect(scene.currentStep).toBe(5)
    expect(scene.isPaused).toBe(true)
    expect(scene.highlightsButton.text.text).toBe('ハイライト')
    scene.destroy()
  })

  it('RP346-35: 個別 unsupported 変種: canShare が false (share 自体はある) では download 1 回', async () => {
    const blob = new Blob(['GIFDATA-35'], { type: 'image/gif' })
    const recorder = fakeRecorder346({ stop: vi.fn(async () => blob) })
    const { share } = installShareNav346({ canShare: false })
    const hl = hlOf({ stepIndex: 5, elapsedMs: 65000 })
    const scene = clipScene346(recorder, [hl])
    scene.selectHighlight(hl)
    await finishSingleClip346(scene, recorder)
    expect(share).not.toHaveBeenCalled()
    expect(downloadBlobFileSpy).toHaveBeenCalledTimes(1)
    expect(downloadBlobFileSpy).toHaveBeenCalledWith(
      'amanuma-clip-chain-1m05s0.gif',
      blob
    )
    expect(scene.currentStep).toBe(5)
    expect(scene.isPaused).toBe(true)
    scene.destroy()
  })

  it('RP346-36: 個別 failed: share が NotAllowedError で reject すると download フォールバック 1 回', async () => {
    const blob = new Blob(['GIFDATA-36'], { type: 'image/gif' })
    const recorder = fakeRecorder346({ stop: vi.fn(async () => blob) })
    const { share } = installShareNav346({
      canShare: true,
      shareImpl: async () => {
        throw new DOMException('not allowed', 'NotAllowedError')
      },
    })
    const hl = hlOf({ stepIndex: 5, elapsedMs: 65000 })
    const scene = clipScene346(recorder, [hl])
    scene.selectHighlight(hl)
    await finishSingleClip346(scene, recorder)
    expect(share).toHaveBeenCalledTimes(1)
    expect(downloadBlobFileSpy).toHaveBeenCalledTimes(1)
    expect(downloadBlobFileSpy).toHaveBeenCalledWith(
      'amanuma-clip-chain-1m05s0.gif',
      blob
    )
    expect(scene.currentStep).toBe(5)
    expect(scene.isPaused).toBe(true)
    scene.destroy()
  })

  it('RP346-37: 個別 stale (N3): stop 保留中に setReplay すると share は呼ばれず download 1 回、新リプレイに触れない', async () => {
    let resolveStop!: (blob: Blob | null) => void
    const stopPromise = new Promise<Blob | null>(resolve => {
      resolveStop = resolve
    })
    const recorder = fakeRecorder346({ stop: vi.fn(() => stopPromise) })
    const { share } = installShareNav346({ canShare: true })
    const hl = hlOf({ stepIndex: 5, elapsedMs: 65000 })
    const scene = clipScene346(recorder, [hl])
    scene.selectHighlight(hl)
    for (let i = 0; i < 40 && recorder.stop.mock.calls.length === 0; i++) {
      scene.update(800)
    }
    expect(recorder.stop).toHaveBeenCalledTimes(1)
    // stop の解決前に世代を進める。
    scene.setReplay([stateWith(0)], steps346(3))
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(false)
    const blob = new Blob(['stale-gif'], { type: 'image/gif' })
    resolveStop(blob)
    await flushAsync346()
    await flushAsync346()
    // 世代が stale なため canShare=true でも share は出さず DL に落とす。
    expect(share).not.toHaveBeenCalled()
    expect(downloadBlobFileSpy).toHaveBeenCalledTimes(1)
    expect(downloadBlobFileSpy).toHaveBeenCalledWith(
      'amanuma-clip-chain-1m05s0.gif',
      blob
    )
    // 新リプレイの stepIndex・ポーズ・ラベルには触れない。
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(false)
    expect(scene.highlightsButton.text.text).toBe('ハイライト')
    scene.destroy()
  })

  it('RP346-38: 「全部シェア」行は 0 件・1 件で非表示、2 件以上 + レコーダ有りで表示。直接呼びも条件不足では no-op', () => {
    const recorder = fakeRecorder346()
    const zero = clipScene346(recorder, [])
    zero.openHighlightPanel()
    expect(zero.highlightPanelShareAllButton.container.visible).toBe(false)
    zero.destroy()

    const one = clipScene346(recorder, [hlOf()])
    one.openHighlightPanel()
    expect(one.highlightPanelShareAllButton.container.visible).toBe(false)
    one.startShareAllClips()
    expect(recorder.start).not.toHaveBeenCalled()
    expect(one.isRecordingClip).toBe(false)
    one.destroy()

    const two = clipScene346(recorder, [
      hlOf(),
      hlOf({ moveIndex: 1, stepIndex: 2, elapsedMs: 1600 }),
    ])
    two.openHighlightPanel()
    expect(two.highlightPanelShareAllButton.container.visible).toBe(true)
    two.destroy()

    // 2 件以上でも clipRecorder 無しでは非表示で、直接呼びも no-op。
    const noRecorder = new ReplayScene({ onExit: vi.fn() })
    noRecorder.setReplay([stateWith(0)], steps346(6), undefined, undefined, {
      highlights: [
        hlOf(),
        hlOf({ moveIndex: 1, stepIndex: 2, elapsedMs: 1600 }),
      ],
    })
    noRecorder.openHighlightPanel()
    expect(noRecorder.highlightPanelShareAllButton.container.visible).toBe(
      false
    )
    noRecorder.startShareAllClips()
    expect(noRecorder.isRecordingClip).toBe(false)
    noRecorder.destroy()
  })

  it('RP346-39: 一括 happy path: N 件を順に作成し進捗ラベルが進み、最後に share 1 回へ配列順に渡る (en は CREATING HIGHLIGHTS 1/N)', async () => {
    const highlights = batchHighlights346()
    const recorder = sequentialRecorder346()
    const { share } = installShareNav346({ canShare: true })
    const scene = clipScene346(recorder, highlights, 14)
    scene.startShareAllClips()
    const labels: string[] = []
    await driveBatch346(scene, label => {
      if (labels[labels.length - 1] !== label) labels.push(label)
    })
    expect(recorder.start).toHaveBeenCalledTimes(3)
    expect(recorder.stop).toHaveBeenCalledTimes(3)
    const i1 = labels.indexOf('ハイライト作成中 1/3')
    const i2 = labels.indexOf('ハイライト作成中 2/3')
    const i3 = labels.indexOf('ハイライト作成中 3/3')
    expect(i1).toBeGreaterThanOrEqual(0)
    expect(i2).toBeGreaterThan(i1)
    expect(i3).toBeGreaterThan(i2)
    expect(share).toHaveBeenCalledTimes(1)
    const files = share.mock.calls[0][0].files as File[]
    expect(files.map(f => f.name)).toEqual(
      highlights.map(h => clipFilename(h, 'gif'))
    )
    expect(files.map(f => f.name)).toEqual([
      'amanuma-clip-chain-0m02s4.gif',
      'amanuma-clip-chain-0m04s0.gif',
      'amanuma-clip-chain-0m05s6.gif',
    ])
    for (let i = 0; i < 3; i++) {
      expect(new TextDecoder().decode(await bytesOf346(files[i]))).toBe(
        `gif-${i + 1}`
      )
    }
    expect(downloadBlobFileSpy).not.toHaveBeenCalled()
    // 末尾でハイライト行ラベルが通常の「ハイライト」に戻る。
    expect(scene.highlightsButton.text.text).toBe('ハイライト')
    expect(scene.currentStep).toBe(7)
    expect(scene.isPaused).toBe(true)
    scene.destroy()

    // en: 進捗ラベルは CREATING HIGHLIGHTS 1/N 形式。
    setLanguage('en')
    const recorderEn = sequentialRecorder346()
    installShareNav346({ canShare: true })
    const sceneEn = clipScene346(recorderEn, highlights.slice(0, 2), 14)
    sceneEn.startShareAllClips()
    expect(sceneEn.highlightsButton.text.text).toBe('CREATING HIGHLIGHTS 1/2')
    await driveBatch346(sceneEn)
    expect(sceneEn.highlightsButton.text.text).toBe('HIGHLIGHTS')
    sceneEn.destroy()
    setLanguage('ja')
  })

  it('RP346-40: 一括 unsupported では ZIP ダウンロード 1 回 (中身は個別ファイル名順・各 GIF バイトと一致)', async () => {
    const highlights = batchHighlights346().slice(0, 2)
    const recorder = sequentialRecorder346()
    const { share } = installShareNav346({ canShare: false })
    const scene = clipScene346(recorder, highlights, 14)
    scene.startShareAllClips()
    await driveBatch346(scene)
    expect(share).not.toHaveBeenCalled()
    expect(downloadBlobFileSpy).toHaveBeenCalledTimes(1)
    const [name, zipBlob] = downloadBlobFileSpy.mock.calls[0] as [string, Blob]
    expect(name).toBe('amanuma-highlights.zip')
    expect(zipBlob.type).toBe('application/zip')
    const entries = parseZipEntries346(await bytesOf346(zipBlob))
    expect(entries.map(e => e.name)).toEqual(
      highlights.map(h => clipFilename(h, 'gif'))
    )
    expect(new TextDecoder().decode(entries[0].data)).toBe('gif-1')
    expect(new TextDecoder().decode(entries[1].data)).toBe('gif-2')
    expect(scene.currentStep).toBe(highlights[1].stepIndex)
    expect(scene.isPaused).toBe(true)
    scene.destroy()
  })

  it('RP346-41: 一括 cancelled では download なし (ZIP も作らない)、最後のハイライトのステップで一時停止復帰', async () => {
    const highlights = batchHighlights346().slice(0, 2)
    const recorder = sequentialRecorder346()
    const { share } = installShareNav346({
      canShare: true,
      shareImpl: async () => {
        throw new DOMException('aborted', 'AbortError')
      },
    })
    const scene = clipScene346(recorder, highlights, 14)
    scene.startShareAllClips()
    await driveBatch346(scene)
    expect(share).toHaveBeenCalledTimes(1)
    expect(downloadBlobFileSpy).not.toHaveBeenCalled()
    expect(scene.currentStep).toBe(highlights[1].stepIndex)
    expect(scene.isPaused).toBe(true)
    expect(scene.highlightsButton.text.text).toBe('ハイライト')
    scene.destroy()
  })

  it('RP346-42: 一括 failed (share が一般エラー) では ZIP ダウンロードへフォールバックする', async () => {
    const highlights = batchHighlights346().slice(0, 2)
    const recorder = sequentialRecorder346()
    installShareNav346({
      canShare: true,
      shareImpl: async () => {
        throw new Error('share failed')
      },
    })
    const scene = clipScene346(recorder, highlights, 14)
    scene.startShareAllClips()
    await driveBatch346(scene)
    expect(downloadBlobFileSpy).toHaveBeenCalledTimes(1)
    const [name, zipBlob] = downloadBlobFileSpy.mock.calls[0] as [string, Blob]
    expect(name).toBe('amanuma-highlights.zip')
    const entries = parseZipEntries346(await bytesOf346(zipBlob))
    expect(entries.map(e => e.name)).toEqual(
      highlights.map(h => clipFilename(h, 'gif'))
    )
    scene.destroy()
  })

  it('RP346-43: 一括 stale (N3): 途中の stop 保留中に setReplay すると残りは作られず、作成済み分だけが ZIP ダウンロードで完遂する', async () => {
    const highlights = batchHighlights346()
    let stopCalls = 0
    let resolveSecond!: (blob: Blob | null) => void
    const secondPromise = new Promise<Blob | null>(resolve => {
      resolveSecond = resolve
    })
    const recorder = fakeRecorder346({
      stop: vi.fn(() => {
        stopCalls++
        if (stopCalls === 2) return secondPromise
        return Promise.resolve(
          new Blob([`gif-${stopCalls}`], { type: 'image/gif' })
        )
      }),
    })
    const { share } = installShareNav346({ canShare: true })
    const scene = clipScene346(recorder, highlights, 14)
    scene.startShareAllClips()
    for (let i = 0; i < 300 && stopCalls < 2; i++) {
      scene.update(800)
      await flushAsync346()
    }
    expect(stopCalls).toBe(2)
    expect(recorder.start).toHaveBeenCalledTimes(2)
    // 2 件目の stop 保留中に世代を進める。
    scene.setReplay([stateWith(0)], steps346(3))
    resolveSecond(new Blob(['gif-2'], { type: 'image/gif' }))
    await flushAsync346()
    await flushAsync346()
    await flushAsync346()
    // 残りキュー (3 件目) は作成されない。
    expect(recorder.start).toHaveBeenCalledTimes(2)
    // 作成済み分は share されず ZIP ダウンロードで完遂する。
    expect(share).not.toHaveBeenCalled()
    expect(downloadBlobFileSpy).toHaveBeenCalledTimes(1)
    const [name, zipBlob] = downloadBlobFileSpy.mock.calls[0] as [string, Blob]
    expect(name).toBe('amanuma-highlights.zip')
    const entries = parseZipEntries346(await bytesOf346(zipBlob))
    expect(entries.map(e => e.name)).toEqual(
      highlights.slice(0, 2).map(h => clipFilename(h, 'gif'))
    )
    expect(new TextDecoder().decode(entries[0].data)).toBe('gif-1')
    expect(new TextDecoder().decode(entries[1].data)).toBe('gif-2')
    // 新リプレイの状態は不変。
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(false)
    expect(scene.currentHighlights).toBeNull()
    scene.destroy()
  })

  it('RP346-44: 一括の部分失敗: 途中の 1 件だけ stop が null / reject でも残りは継続し、最終 share には成功分だけ。全件失敗なら何も渡されない', async () => {
    const highlights = batchHighlights346()
    const { share } = installShareNav346({ canShare: true })

    // 途中が null のケース。
    let callsA = 0
    const recorderA = fakeRecorder346({
      stop: vi.fn(async () => {
        callsA++
        return callsA === 2
          ? null
          : new Blob([`gif-${callsA}`], { type: 'image/gif' })
      }),
    })
    const sceneA = clipScene346(recorderA, highlights, 14)
    sceneA.startShareAllClips()
    await driveBatch346(sceneA)
    expect(recorderA.stop).toHaveBeenCalledTimes(3)
    expect(share).toHaveBeenCalledTimes(1)
    const filesA = share.mock.calls[0][0].files as File[]
    expect(filesA.map(f => f.name)).toEqual(
      [highlights[0], highlights[2]].map(h => clipFilename(h, 'gif'))
    )
    expect(downloadBlobFileSpy).not.toHaveBeenCalled()
    expect(sceneA.currentStep).toBe(highlights[2].stepIndex)
    expect(sceneA.isPaused).toBe(true)
    sceneA.destroy()
    share.mockClear()
    downloadBlobFileSpy.mockClear()

    // 途中が reject のケース。
    let callsB = 0
    const recorderB = fakeRecorder346({
      stop: vi.fn(async () => {
        callsB++
        if (callsB === 2) throw new Error('stop failed')
        return new Blob([`gif-${callsB}`], { type: 'image/gif' })
      }),
    })
    const sceneB = clipScene346(recorderB, highlights, 14)
    sceneB.startShareAllClips()
    await driveBatch346(sceneB)
    expect(share).toHaveBeenCalledTimes(1)
    const filesB = share.mock.calls[0][0].files as File[]
    expect(filesB.map(f => f.name)).toEqual(
      [highlights[0], highlights[2]].map(h => clipFilename(h, 'gif'))
    )
    expect(downloadBlobFileSpy).not.toHaveBeenCalled()
    sceneB.destroy()
    share.mockClear()

    // 全件失敗: share も download も呼ばれない (files 0 件ガード)。
    const recorderC = fakeRecorder346({
      stop: vi.fn(async () => null),
    })
    const sceneC = clipScene346(recorderC, highlights.slice(0, 2), 14)
    sceneC.startShareAllClips()
    await driveBatch346(sceneC)
    expect(share).not.toHaveBeenCalled()
    expect(downloadBlobFileSpy).not.toHaveBeenCalled()
    expect(sceneC.isPaused).toBe(true)
    expect(sceneC.highlightsButton.text.text).toBe('ハイライト')
    sceneC.destroy()
  })

  it('RP346-45: S2: パネル 2 ページ目で dim に pointertap してもページは戻らずパネルも開いたまま。直接 openHighlightPanel 再呼びも no-op', () => {
    const highlights = Array.from({ length: 7 }, (_, i) =>
      hlOf({ moveIndex: i, stepIndex: i + 1, elapsedMs: (i + 1) * 800 })
    )
    const recorder = fakeRecorder346()
    const scene = clipScene346(recorder, highlights, 10)
    scene.openHighlightPanel()
    internals346Of(scene).panelNextButton.text.emit(
      'pointertap',
      stubPointerEvent
    )
    expect(scene.highlightPanelPageIndex).toBe(1)
    const panel = internals346Of(scene).highlightPanel
    const dim = panel.children[0] as unknown as {
      eventMode: string
      hitArea: unknown
      emit: (event: string, arg: unknown) => void
    }
    // dim は全面を覆ってタップを遮断する (S2)。
    expect(dim.eventMode).toBe('static')
    expect(dim.hitArea).toEqual(
      new Rectangle(-VIEW_W / 2, -VIEW_H / 2, VIEW_W, VIEW_H)
    )
    dim.emit('pointertap', stubPointerEvent)
    expect(scene.highlightPanelPageIndex).toBe(1)
    expect(scene.isHighlightPanelOpen).toBe(true)
    scene.openHighlightPanel()
    expect(scene.highlightPanelPageIndex).toBe(1)
    expect(scene.isHighlightPanelOpen).toBe(true)
    scene.destroy()
  })

  it('RP346-46: S2 の裏面: パネル表示中でもパネル自身の行タップは効く', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    const first = hlOf({ stepIndex: 3 })
    scene.setReplay([stateWith(0)], steps346(6), undefined, undefined, {
      highlights: [
        first,
        hlOf({ moveIndex: 1, stepIndex: 2, elapsedMs: 1600 }),
      ],
    })
    scene.openHighlightPanel()
    scene.highlightPanelButtons[0].text.emit('pointertap', stubPointerEvent)
    // レコーダ無しのためシーク + 一時停止 + パネルが閉じる。
    expect(scene.currentStep).toBe(3)
    expect(scene.isPaused).toBe(true)
    expect(scene.isHighlightPanelOpen).toBe(false)
    scene.destroy()
  })

  it('RP346-47: download が例外を投げても (個別・一括とも) 終了処理が完走し、ステップ復帰・一時停止・ラベル復帰が行われる', async () => {
    // 個別 (navigator に share が無く download 経路)。
    const recorder = fakeRecorder346()
    const hl = hlOf({ stepIndex: 5, elapsedMs: 65000 })
    const scene = clipScene346(recorder, [hl])
    downloadBlobFileSpy.mockImplementationOnce(() => {
      throw new Error('download boom')
    })
    scene.selectHighlight(hl)
    await finishSingleClip346(scene, recorder)
    expect(downloadBlobFileSpy).toHaveBeenCalledTimes(1)
    expect(scene.currentStep).toBe(5)
    expect(scene.isPaused).toBe(true)
    expect(scene.isRecordingClip).toBe(false)
    expect(scene.highlightsButton.text.text).toBe('ハイライト')
    scene.destroy()

    // 一括 (canShare=false で ZIP ダウンロード経路)。
    downloadBlobFileSpy.mockClear()
    downloadBlobFileSpy.mockImplementationOnce(() => {
      throw new Error('zip download boom')
    })
    installShareNav346({ canShare: false })
    const highlights = batchHighlights346().slice(0, 2)
    const recorderB = sequentialRecorder346()
    const sceneB = clipScene346(recorderB, highlights, 14)
    sceneB.startShareAllClips()
    await driveBatch346(sceneB)
    expect(downloadBlobFileSpy).toHaveBeenCalledTimes(1)
    expect(sceneB.currentStep).toBe(highlights[1].stepIndex)
    expect(sceneB.isPaused).toBe(true)
    expect(sceneB.highlightsButton.text.text).toBe('ハイライト')
    sceneB.destroy()
  })

  it('RP346-48: B-2: 一括作成の途中で recorder.start() が false になると作成済み分だけが完遂され、全件未作成なら何も渡されない', async () => {
    installShareNav346({ canShare: false })
    const highlights = batchHighlights346()
    let startCalls = 0
    let stopCalls = 0
    const recorder = fakeRecorder346({
      start: vi.fn(() => {
        startCalls++
        return startCalls === 1
      }),
      stop: vi.fn(
        async () => new Blob([`gif-${++stopCalls}`], { type: 'image/gif' })
      ),
    })
    const scene = clipScene346(recorder, highlights, 14)
    scene.startShareAllClips()
    await driveBatch346(scene)
    expect(recorder.start).toHaveBeenCalledTimes(2)
    // 作成済み 1 件だけが ZIP ダウンロードで完遂する。
    expect(downloadBlobFileSpy).toHaveBeenCalledTimes(1)
    const [name, zipBlob] = downloadBlobFileSpy.mock.calls[0] as [string, Blob]
    expect(name).toBe('amanuma-highlights.zip')
    const entries = parseZipEntries346(await bytesOf346(zipBlob))
    expect(entries.map(e => e.name)).toEqual([
      clipFilename(highlights[0], 'gif'),
    ])
    expect(new TextDecoder().decode(entries[0].data)).toBe('gif-1')
    // 状態復帰は失敗したハイライトのステップ + 一時停止。
    expect(scene.currentStep).toBe(highlights[1].stepIndex)
    expect(scene.isPaused).toBe(true)
    expect(scene.highlightsButton.text.text).toBe('ハイライト')
    scene.destroy()

    // 全件未作成 (先頭から start が false) なら何も渡されない。
    const recorderAllFail = fakeRecorder346({
      start: vi.fn(() => false),
    })
    const sceneAllFail = clipScene346(
      recorderAllFail,
      highlights.slice(0, 2),
      14
    )
    sceneAllFail.startShareAllClips()
    await flushAsync346()
    expect(downloadBlobFileSpy).toHaveBeenCalledTimes(1) // 増えていない
    expect(sceneAllFail.currentStep).toBe(highlights[0].stepIndex)
    expect(sceneAllFail.isPaused).toBe(true)
    sceneAllFail.destroy()
  })
})

describe('ReplayScene 動画録画とクリップ作成の相互排他 (Issue #346 レビュー M1, RP346-49〜RP346-54)', () => {
  beforeEach(() => {
    setLanguage('ja')
    downloadBlobFileSpy.mockClear()
    clearNavigatorShareM1()
  })
  afterEach(() => {
    setLanguage('ja')
    clearNavigatorShareM1()
  })

  function clearNavigatorShareM1(): void {
    const nav = window.navigator as unknown as {
      share?: unknown
      canShare?: unknown
    }
    delete nav.share
    delete nav.canShare
  }

  interface FakeVideoRecorderM1 {
    recorder: ReplayVideoRecorderLike
    start: ReturnType<typeof vi.fn>
    stop: ReturnType<typeof vi.fn>
    abort: ReturnType<typeof vi.fn>
  }

  /** 同期で停止が完了する動画レコーダフェイク (#345 のフェイクと同じ流儀)。 */
  function fakeVideoRecorderM1(): FakeVideoRecorderM1 {
    let recording = false
    let sessionCounter = 0
    const endedListeners = new Set<() => void>()
    const start = vi.fn(() => {
      recording = true
      sessionCounter++
      return true
    })
    const stop = vi.fn(() => {
      if (!recording) return
      recording = false
      for (const listener of [...endedListeners]) listener()
    })
    const abort = vi.fn(() => {
      if (!recording) return
      recording = false
      for (const listener of [...endedListeners]) listener()
    })
    return {
      recorder: {
        isSupported: () => true,
        isRecording: () => recording,
        // Issue #352 で増えたインタフェース分 (世代・破棄・エラー
        // 通知)。このフェイクは同期停止のみで、エラーは発火しない。
        sessionId: () => sessionCounter,
        start,
        stop,
        abort,
        onRecordingEnded: (listener: () => void) => {
          endedListeners.add(listener)
          return () => {
            endedListeners.delete(listener)
          }
        },
        onRecordingError: () => () => undefined,
      },
      start,
      stop,
      abort,
    }
  }

  /** 動画レコーダと GIF レコーダの両方を注入したシーン。 */
  function bothSceneM1(
    video: FakeVideoRecorderM1,
    clip: FakeClipRecorder346,
    highlights: ReplayHighlight[],
    stepTotal = 12
  ): ReplayScene {
    const scene = new ReplayScene({
      onExit: vi.fn(),
      videoRecorder: video.recorder,
      clipRecorder: clip as unknown as ReplayGifRecorderLike,
    })
    scene.setReplay([stateWith(0)], steps346(stepTotal), undefined, undefined, {
      highlights,
    })
    return scene
  }

  /** 個別クリップ: stop が呼ばれるまで update し、終了処理を流す。 */
  async function finishSingleClipM1(
    scene: ReplayScene,
    clip: FakeClipRecorder346
  ): Promise<void> {
    for (let i = 0; i < 40 && clip.stop.mock.calls.length === 0; i++) {
      scene.update(800)
    }
    await flushAsync346()
    await flushAsync346()
  }

  /** 一括作成: 録画が終わり一時停止へ復帰するまで update + flush を回す。 */
  async function driveBatchM1(scene: ReplayScene): Promise<void> {
    for (let i = 0; i < 600; i++) {
      if (!scene.isRecordingClip && scene.isPaused) return
      scene.update(800)
      await flushAsync346()
    }
    throw new Error('driveBatchM1: 一括作成が終了しなかった')
  }

  it('RP346-49: M1: 単発クリップ作成中に handleVideoRowTap を呼んでも動画録画は始まらずステップも変わらず、クリップ作成がそのまま完走する', async () => {
    const video = fakeVideoRecorderM1()
    const blob = new Blob(['gif'], { type: 'image/gif' })
    const clip = fakeRecorder346({ stop: vi.fn(async () => blob) })
    const hl = hlOf({ stepIndex: 5, elapsedMs: 65000 })
    const scene = bothSceneM1(video, clip, [hl])
    // Issue #352: setReplay で全編エンコードが自動開始している。
    // クリップ導線を使うには先に動画行タップで取り消す (実利用の
    // 流れそのまま)。
    expect(video.start).toHaveBeenCalledTimes(1)
    expect(scene.isVideoRecording).toBe(true)
    scene.handleVideoRowTap()
    expect(scene.isVideoRecording).toBe(false)
    scene.selectHighlight(hl)
    expect(scene.isRecordingClip).toBe(true)
    expect(scene.currentStep).toBe(2)
    expect(scene.isPaused).toBe(false)
    // 作成中に動画行を直接叩く: 入口ガードで弾かれる。
    scene.handleVideoRowTap()
    expect(video.start).toHaveBeenCalledTimes(1)
    expect(scene.isVideoRecording).toBe(false)
    expect(scene.currentStep).toBe(2)
    expect(scene.isPaused).toBe(false)
    expect(scene.isRecordingClip).toBe(true)
    // クリップ作成はそのまま完走し、通常の完遂処理 (DL + 場面
    // ステップ + 一時停止 + ラベル復帰) が行われる。
    await finishSingleClipM1(scene, clip)
    expect(clip.stop).toHaveBeenCalledTimes(1)
    expect(downloadBlobFileSpy).toHaveBeenCalledTimes(1)
    expect(downloadBlobFileSpy).toHaveBeenCalledWith(
      'amanuma-clip-chain-1m05s0.gif',
      blob
    )
    expect(scene.currentStep).toBe(5)
    expect(scene.isPaused).toBe(true)
    expect(scene.isRecordingClip).toBe(false)
    expect(scene.highlightsButton.text.text).toBe('ハイライト')
    expect(video.start).toHaveBeenCalledTimes(1)
    scene.destroy()
  })

  it('RP346-50: M1: 一括作成中も handleVideoRowTap は効かず、一括作成がそのまま完走する', async () => {
    const video = fakeVideoRecorderM1()
    const clip = fakeRecorder346()
    const highlights = [
      hlOf({ stepIndex: 3, elapsedMs: 2400 }),
      hlOf({ moveIndex: 1, stepIndex: 5, elapsedMs: 4000 }),
    ]
    const scene = bothSceneM1(video, clip, highlights, 14)
    // Issue #352: 自動開始したエンコードを先に取り消す (RP346-49
    // と同じ実利用の流れ)。
    expect(video.start).toHaveBeenCalledTimes(1)
    scene.handleVideoRowTap()
    expect(scene.isVideoRecording).toBe(false)
    scene.startShareAllClips()
    expect(scene.isRecordingClip).toBe(true)
    expect(scene.currentStep).toBe(0)
    scene.handleVideoRowTap()
    expect(video.start).toHaveBeenCalledTimes(1)
    expect(scene.isVideoRecording).toBe(false)
    expect(scene.currentStep).toBe(0)
    expect(scene.isRecordingClip).toBe(true)
    // 一括作成は完走する (share 未対応のため ZIP ダウンロード 1 回)。
    await driveBatchM1(scene)
    expect(clip.start).toHaveBeenCalledTimes(2)
    expect(clip.stop).toHaveBeenCalledTimes(2)
    expect(downloadBlobFileSpy).toHaveBeenCalledTimes(1)
    expect(downloadBlobFileSpy.mock.calls[0][0]).toBe('amanuma-highlights.zip')
    expect(scene.currentStep).toBe(5)
    expect(scene.isPaused).toBe(true)
    expect(scene.isRecordingClip).toBe(false)
    expect(scene.highlightsButton.text.text).toBe('ハイライト')
    expect(video.start).toHaveBeenCalledTimes(1)
    scene.destroy()
  })

  it('RP346-51: M1: パネル表示中は動画行が効かない (dim の遮断・行タップ・直接メソッド呼びのいずれでも)', () => {
    const video = fakeVideoRecorderM1()
    const clip = fakeRecorder346()
    const scene = bothSceneM1(video, clip, [hlOf()])
    // Issue #352: 自動開始したエンコード中はパネル自体が開かない
    // ため、先に動画行タップで取り消してからパネルを開く。
    expect(video.start).toHaveBeenCalledTimes(1)
    scene.handleVideoRowTap()
    expect(scene.isVideoRecording).toBe(false)
    scene.openHighlightPanel()
    expect(scene.isHighlightPanelOpen).toBe(true)
    // 入口ガード: 直接メソッド呼び。
    scene.handleVideoRowTap()
    expect(video.start).toHaveBeenCalledTimes(1)
    // 動画行タップ (ハンドラ経由でも同じ入口ガードに届く)。
    scene.videoRecordButton.text.emit('pointertap', stubPointerEvent)
    expect(video.start).toHaveBeenCalledTimes(1)
    // 既存の遮断: dim のタップは下層へ透過せず、パネルも開いたまま。
    const panel = internals346Of(scene).highlightPanel
    const dim = panel.children[0] as unknown as {
      emit: (event: string, arg: unknown) => void
    }
    dim.emit('pointertap', stubPointerEvent)
    expect(scene.isHighlightPanelOpen).toBe(true)
    expect(video.start).toHaveBeenCalledTimes(1)
    expect(scene.isVideoRecording).toBe(false)
    expect(scene.currentStep).toBe(0)
    scene.destroy()
  })

  it('RP346-52: M1: 動画録画中に openHighlightPanel を呼んでもパネルは開かない (ハイライト行タップでも同じ)', () => {
    const video = fakeVideoRecorderM1()
    const clip = fakeRecorder346()
    const scene = bothSceneM1(video, clip, [hlOf()])
    // Issue #352: 動画録画中 = setReplay で自動開始したエンコード中。
    expect(video.start).toHaveBeenCalledTimes(1)
    expect(scene.isVideoRecording).toBe(true)
    scene.openHighlightPanel()
    expect(scene.isHighlightPanelOpen).toBe(false)
    scene.highlightsButton.text.emit('pointertap', stubPointerEvent)
    expect(scene.isHighlightPanelOpen).toBe(false)
    expect(scene.isRecordingClip).toBe(false)
    scene.destroy()
  })

  it('RP346-53: M1: 動画録画中に selectHighlight / startShareAllClips を直接呼んでも no-op (クリップは始まらずステップも動かない)', () => {
    const video = fakeVideoRecorderM1()
    const clip = fakeRecorder346()
    const highlights = [
      hlOf({ stepIndex: 5 }),
      hlOf({ moveIndex: 1, stepIndex: 7, elapsedMs: 1600 }),
    ]
    const scene = bothSceneM1(video, clip, highlights, 14)
    // Issue #352: 動画録画中 = setReplay で自動開始したエンコード中。
    expect(scene.isVideoRecording).toBe(true)
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(false)
    scene.selectHighlight(highlights[0])
    expect(clip.start).not.toHaveBeenCalled()
    expect(scene.isRecordingClip).toBe(false)
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(false)
    scene.startShareAllClips()
    expect(clip.start).not.toHaveBeenCalled()
    expect(scene.isRecordingClip).toBe(false)
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(false)
    expect(scene.isHighlightPanelOpen).toBe(false)
    scene.destroy()
  })

  it('RP346-54: M1: 動画エンコードを取り消した後はハイライト導線が再び効く (ガードが状態追随であること)', () => {
    const video = fakeVideoRecorderM1()
    const clip = fakeRecorder346()
    const hl = hlOf({ stepIndex: 5 })
    const scene = bothSceneM1(video, clip, [hl])
    // Issue #352: エンコードは setReplay で自動開始している。
    expect(scene.isVideoRecording).toBe(true)
    // 取り消す (同期フェイクでは即座に録画状態が落ちる)。
    scene.handleVideoRowTap()
    expect(video.abort).toHaveBeenCalledTimes(1)
    expect(scene.isVideoRecording).toBe(false)
    expect(scene.videoRecordButton.text.text).toBe('動画')
    // パネルが開き、個別作成も始まる。
    scene.openHighlightPanel()
    expect(scene.isHighlightPanelOpen).toBe(true)
    scene.closeHighlightPanel()
    expect(scene.isHighlightPanelOpen).toBe(false)
    scene.selectHighlight(hl)
    expect(clip.start).toHaveBeenCalledTimes(1)
    expect(scene.isRecordingClip).toBe(true)
    scene.destroy()
  })
})

describe('ハイライトのラベルとファイル名 (Issue #346)', () => {
  beforeEach(() => {
    setLanguage('ja')
  })
  afterEach(() => {
    setLanguage('ja')
  })

  it('RP346-26: highlightRowLabel は ja で「3連鎖 1:05.0」形式、対戦では P1/P2 前缀', () => {
    const hl = hlOf({ chainLevel: 3, elapsedMs: 65000 })
    expect(highlightRowLabel(hl, false)).toBe('3連鎖 1:05.0')
    expect(highlightRowLabel(hl, true)).toBe('P1 3連鎖 1:05.0')
    expect(
      highlightRowLabel(
        hlOf({ player: 1, chainLevel: 3, elapsedMs: 65000 }),
        true
      )
    ).toBe('P2 3連鎖 1:05.0')
  })

  it('RP346-27: セブンランは数字列 777/7777/77777、ピンチは辞書ラベル', () => {
    const run = (len: number) =>
      hlOf({ kind: 'sevenRun', chainLevel: undefined, sevenRunLength: len })
    expect(highlightRowLabel(run(3), false)).toBe('777 0:00.0')
    expect(highlightRowLabel(run(4), false)).toBe('7777 0:00.0')
    expect(highlightRowLabel(run(5), false)).toBe('77777 0:00.0')
    expect(
      highlightRowLabel(hlOf({ kind: 'pinch', chainLevel: undefined }), false)
    ).toBe('ピンチ脱出 0:00.0')
  })

  it('RP346-28: en では英語ラベルになり、言語切替でパネル表示中もその場で差し替わる', () => {
    const hl = hlOf({ chainLevel: 3, elapsedMs: 65000, stepIndex: 5 })
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([stateWith(0)], steps346(8), undefined, undefined, {
      highlights: [hl],
    })
    scene.openHighlightPanel()
    expect(scene.highlightPanelButtons[0].text.text).toBe('3連鎖 1:05.0')
    setLanguage('en')
    expect(highlightRowLabel(hl, false)).toBe('3 CHAIN 1:05.0')
    expect(
      highlightRowLabel(hlOf({ kind: 'pinch', chainLevel: undefined }), false)
    ).toBe('PINCH ESCAPE 0:00.0')
    expect(scene.highlightPanelButtons[0].text.text).toBe('3 CHAIN 1:05.0')
    scene.destroy()
  })

  it('RP346-29: 録画中に言語切替しても行は作成中ラベルを保つ', () => {
    const recorder = fakeRecorder346()
    const scene = new ReplayScene({
      onExit: vi.fn(),
      clipRecorder: recorder as unknown as ReplayGifRecorderLike,
    })
    scene.setReplay([stateWith(0)], steps346(12), undefined, undefined, {
      highlights: [hlOf({ stepIndex: 5 })],
    })
    scene.selectHighlight(hlOf({ stepIndex: 5 }))
    expect(scene.highlightsButton.text.text).toBe('ハイライト作成中')
    setLanguage('en')
    expect(scene.highlightsButton.text.text).toBe('CREATING HIGHLIGHTS')
    setLanguage('ja')
    expect(scene.highlightsButton.text.text).toBe('ハイライト作成中')
    scene.destroy()
  })

  it('RP353-01: 一括作成中に言語切替しても進捗サフィックス (n/総数) が維持される (Issue #353 レビュー S3)', () => {
    const recorder = fakeRecorder346()
    const scene = new ReplayScene({
      onExit: vi.fn(),
      clipRecorder: recorder as unknown as ReplayGifRecorderLike,
    })
    const highlights = [3, 5, 7].map(s =>
      hlOf({ moveIndex: s - 1, stepIndex: s, elapsedMs: s * 800 })
    )
    scene.setReplay([stateWith(0)], steps346(14), undefined, undefined, {
      highlights,
    })
    scene.startShareAllClips()
    expect(scene.highlightsButton.text.text).toBe('ハイライト作成中 1/3')
    setLanguage('en')
    expect(scene.highlightsButton.text.text).toBe('CREATING HIGHLIGHTS 1/3')
    setLanguage('ja')
    expect(scene.highlightsButton.text.text).toBe('ハイライト作成中 1/3')
    scene.destroy()
  })

  it('RP353-02: ハイライト行の判定幅はシングルで定数 773.8、対戦では専用定数で引き直され下限 320 になる (Issue #353 レビュー S1 / S2)', () => {
    // S2: 件数に上限はないため定数は総数 3 桁までカバーする前提の
    // 安全側の値 (前提内最大 'CREATING HIGHLIGHTS 100/100')。
    expect(HIGHLIGHT_BUTTON_MAX_DISPLAY_WIDTH_PX).toBe(773.8)
    // S1: 対戦専用定数は 773.8 × 17/50、一時停止行と同じ方式で
    // setReplay が引き直す。下限 320 未満のため判定は下限になる。
    expect(HIGHLIGHT_BUTTON_BATTLE_MAX_DISPLAY_WIDTH_PX).toBe(263.1)
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([stateWith(0)], steps346(6), undefined, undefined, {
      highlights: [hlOf()],
    })
    expect(scene.highlightsButton.text.hitArea).toEqual(
      new Rectangle(-773.8, -30, 773.8, 60)
    )
    scene.setReplay(
      [stateWith(0), stateWith(0)],
      [[stateWith(10), stateWith(20)]],
      undefined,
      undefined,
      { highlights: [hlOf()] }
    )
    expect(scene.highlightsButton.text.hitArea).toEqual(
      new Rectangle(-320, -30, 320, 60)
    )
    // シングルへ戻すと 773.8 へ引き直される。
    scene.setReplay([stateWith(0)], steps346(6), undefined, undefined, {
      highlights: [hlOf()],
    })
    expect(scene.highlightsButton.text.hitArea).toEqual(
      new Rectangle(-773.8, -30, 773.8, 60)
    )
    scene.destroy()
  })

  it('RP346-31: formatHighlightTime の境界 (0 / 59,999 / 60,000 / 61,999)', () => {
    expect(formatHighlightTime(0)).toBe('0:00.0')
    expect(formatHighlightTime(59999)).toBe('0:59.9')
    expect(formatHighlightTime(60000)).toBe('1:00.0')
    expect(formatHighlightTime(61999)).toBe('1:01.9')
  })

  it('RP346-32: clipFilename は amanuma-clip-chain-1m05s0.webm 形式 (1/10 秒桁つき)、負値・未設定は 0m00s0', () => {
    // 形式は <分>m<秒2桁>s<1/10秒1桁> (B-1 修正済み)。
    expect(clipFilename(hlOf({ elapsedMs: 65000 }), 'webm')).toBe(
      'amanuma-clip-chain-1m05s0.webm'
    )
    expect(clipFilename(hlOf({ elapsedMs: 59900 }), 'webm')).toBe(
      'amanuma-clip-chain-0m59s9.webm'
    )
    expect(clipFilename(hlOf({ elapsedMs: 60000 }), 'webm')).toBe(
      'amanuma-clip-chain-1m00s0.webm'
    )
    expect(clipFilename(hlOf({ elapsedMs: 0 }), 'webm')).toBe(
      'amanuma-clip-chain-0m00s0.webm'
    )
    expect(clipFilename(hlOf({ elapsedMs: -1000 }), 'webm')).toBe(
      'amanuma-clip-chain-0m00s0.webm'
    )
    expect(clipFilename(hlOf({ elapsedMs: Number.NaN }), 'webm')).toBe(
      'amanuma-clip-chain-0m00s0.webm'
    )
  })
})

// ----------------------------------------------------------------------
// Issue #340: 操作行の判定幅は、OptionsScene と同じ実測記録の定数方式で
// 決まる。判定幅 = rowHitWidthPx(下限 = スロット幅, 実測最大表示幅の定数)。
// 実測定数は PREV 129.1 / NEXT 129.6 / PLAY_PAUSE 206.9 /
// 対戦例外用 120.0 (旧 29px 実測値を安全側の上限として保持。
// 現行 26px の実最大は 107.6) / KIFU 117.4 で、全て下限
// (140 / 240) 未満のため、現行では全ボタンの判定幅 = 下限の
// ままになるのが仕様である。
// 旧方式 (実物 Text.width の実行時導出) へ逆戻りすると落ちるよう、
// Text.width の stub には追随しないこと (P06 / P07) と、判定幅決定が
// Text.width を一切読まないこと (P10) を判別ピンとして置く。
// 状態の発火は公開経路 (setPaused 切替 = togglePlayPause /
// 言語切替 = setLanguage / setReplay) で行う。
// ----------------------------------------------------------------------

describe('ReplayScene 操作行の判定幅 = 実測記録の定数方式 (Issue #340)', () => {
  const scenes: ReplayScene[] = []

  interface QA340Internals {
    prevButton: ControlButton
    playPauseButton: ControlButton
    nextButton: ControlButton
    kifuButton: ControlButton
  }
  const ints = (s: ReplayScene): QA340Internals =>
    s as unknown as QA340Internals

  /** 全ボタンと、その判定幅の下限 (スロット幅) [px]。 */
  function buttonsWithFloor(
    s: ReplayScene
  ): { button: ControlButton; floor: number }[] {
    const i = ints(s)
    return [
      { button: i.prevButton, floor: 140 },
      { button: i.playPauseButton, floor: 240 },
      { button: i.nextButton, floor: 140 },
      { button: i.kifuButton, floor: 140 },
    ]
  }

  beforeEach(() => {
    localStorage.clear()
    setLanguage('ja')
  })

  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
    setLanguage('ja')
    localStorage.clear()
  })

  function makeScene(withReplay = true, withKifu = false): ReplayScene {
    const scene = new ReplayScene({
      onExit: vi.fn(),
      ...(withKifu ? { onKifuYaml: vi.fn() } : {}),
    })
    scenes.push(scene)
    if (withReplay) {
      scene.setReplay(
        [stateWith(0)],
        [[stateWith(70)], [stateWith(140)]],
        withKifu ? vi.fn() : undefined
      )
    }
    return scene
  }

  function hitOf(b: ControlButton): Rectangle {
    const hit = b.text.hitArea as Rectangle | null
    if (!hit) throw new Error('hitArea が未設定')
    return hit
  }

  /** 全ボタンの判定が下限 (140 / 240) の矩形と一致することを assert する。 */
  function expectAllFloors(s: ReplayScene): void {
    for (const { button, floor } of buttonsWithFloor(s)) {
      expect(hitOf(button)).toEqual(new Rectangle(-floor, -30, floor, 60))
    }
  }

  /** 全ボタンの hitArea の値コピー (冪等性比較用)。 */
  function snapshotHits(s: ReplayScene): {
    x: number
    y: number
    width: number
    height: number
  }[] {
    return buttonsWithFloor(s).map(({ button }) => {
      const h = hitOf(button)
      return { x: h.x, y: h.y, width: h.width, height: h.height }
    })
  }

  /** Text.width を差し替え可能な stub にする。返り値で値を差し替える。 */
  function stubWidth(text: Text, initial: number): (v: number) => void {
    let current = initial
    Object.defineProperty(text, 'width', {
      configurable: true,
      get: () => current,
    })
    return (v: number) => {
      current = v
    }
  }

  /** Text.width の getter を例外を投げる stub にする。 */
  function stubThrowingWidth(text: Text): void {
    Object.defineProperty(text, 'width', {
      configurable: true,
      get: () => {
        throw new Error('canvas 計測不能 (stub)')
      },
    })
  }

  it('QA340-P01: 全ボタンの判定幅は言語 ja / en のどちらでも下限 (140/240) と一致する (定数方式の状態走査ピン)', () => {
    const scene = makeScene(true, true)
    const i = ints(scene)
    expectAllFloors(scene)
    setLanguage('en')
    expect(i.prevButton.text.text).toBe('PREV')
    expect(i.nextButton.text.text).toBe('NEXT')
    expect(i.kifuButton.text.text).toBe('KIFU')
    expectAllFloors(scene)
    setLanguage('ja')
    expectAllFloors(scene)
  })

  it('QA340-P02: 一時停止行のラベル状態 (PAUSE⇄RESUME) が ja / en どちらでも切り替わっても判定幅は下限 240 のまま', () => {
    const scene = makeScene()
    const pp = ints(scene).playPauseButton
    expect(pp.text.text).toBe('一時停止')
    expectAllFloors(scene)
    scene.togglePlayPause()
    expect(scene.isPaused).toBe(true)
    expect(pp.text.text).toBe('再生')
    expectAllFloors(scene)
    scene.togglePlayPause()
    expect(scene.isPaused).toBe(false)
    expect(pp.text.text).toBe('一時停止')
    expectAllFloors(scene)
    setLanguage('en')
    expect(pp.text.text).toBe('PAUSE')
    expectAllFloors(scene)
    scene.togglePlayPause()
    expect(pp.text.text).toBe('RESUME')
    expectAllFloors(scene)
    scene.togglePlayPause()
    expect(pp.text.text).toBe('PAUSE')
    expectAllFloors(scene)
  })

  it('QA340-P03: 全ボタンの width getter が例外を投げても操作は壊れず判定は下限のまま (定数方式では width を読まないため例外は伝播しない)', () => {
    const scene = makeScene()
    for (const { button } of buttonsWithFloor(scene)) {
      stubThrowingWidth(button.text)
    }
    expect(() => scene.togglePlayPause()).not.toThrow()
    expect(() => scene.togglePlayPause()).not.toThrow()
    expect(() => setLanguage('en')).not.toThrow()
    expect(() => setLanguage('ja')).not.toThrow()
    expect(() =>
      scene.setReplay([stateWith(0)], [[stateWith(70)]])
    ).not.toThrow()
    expect(() =>
      scene.setReplay(
        [stateWith(0), stateWith(0)],
        [[stateWith(10), stateWith(20)]]
      )
    ).not.toThrow()
    expectAllFloors(scene)
  })

  it('QA340-P04: スタイルが通常 50px でも対戦例外 (一時停止 26px / 前へ・次へ 41px、Issue #317 波及) でも全ボタンの判定幅は下限 (140/240) のまま', () => {
    const scene = makeScene()
    const i = ints(scene)
    expect(i.playPauseButton.text.style.fontSize).toBe(50)
    expectAllFloors(scene)
    // 対戦 (2 盤面): 全行が対戦例外サイズになるが、判定は下限のまま。
    scene.setReplay(
      [stateWith(0), stateWith(0)],
      [[stateWith(10), stateWith(20)]]
    )
    expect(i.playPauseButton.text.style.fontSize).toBe(26)
    expect(i.prevButton.text.style.fontSize).toBe(41)
    expect(i.nextButton.text.style.fontSize).toBe(41)
    expectAllFloors(scene)
    // シングルへ戻すと 50px へ復帰し、判定はやはり下限のまま。
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    expect(i.playPauseButton.text.style.fontSize).toBe(50)
    expectAllFloors(scene)
  })

  it('QA340-P05: 棋譜行の有無 (ハンドラ付き / 無し) が切り替わっても全ボタンの判定幅は下限 (140/240) のまま', () => {
    const scene = makeScene()
    const kifu = ints(scene).kifuButton
    expect(scene.hasKifuDownload).toBe(false)
    expect(kifu.container.visible).toBe(false)
    expectAllFloors(scene)
    scene.setReplay([stateWith(0)], [[stateWith(70)]], vi.fn())
    expect(scene.hasKifuDownload).toBe(true)
    expect(kifu.container.visible).toBe(true)
    expectAllFloors(scene)
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    expect(scene.hasKifuDownload).toBe(false)
    expect(kifu.container.visible).toBe(false)
    expectAllFloors(scene)
    // コンストラクタ渡しで棋譜行が出ているシーンでも同じ。
    const withKifu = makeScene(true, true)
    expect(withKifu.hasKifuDownload).toBe(true)
    expectAllFloors(withKifu)
  })

  it('QA340-P06: 全ボタンの Text.width を 400 に stub しても判定幅は変わらない (stub 非追随 = 実行時導出へ逆戻りする変異を落とす判別ピン)', () => {
    const scene = makeScene(true, true)
    for (const { button } of buttonsWithFloor(scene)) {
      stubWidth(button.text, 400)
    }
    expectAllFloors(scene)
    scene.togglePlayPause()
    expectAllFloors(scene)
    scene.togglePlayPause()
    expectAllFloors(scene)
    setLanguage('en')
    expectAllFloors(scene)
    scene.setReplay(
      [stateWith(0), stateWith(0)],
      [[stateWith(10), stateWith(20)]]
    )
    expectAllFloors(scene)
    scene.setReplay([stateWith(0)], [[stateWith(70)]], vi.fn())
    expectAllFloors(scene)
    setLanguage('ja')
    expectAllFloors(scene)
  })

  it('QA340-P07: stub 値を拡大 (400→1000)・縮小 (→10) へ差し替えても判定幅は下限のまま追随しない (拡大にも縮小にもラチェットしない)', () => {
    const scene = makeScene()
    const i = ints(scene)
    const setPp = stubWidth(i.playPauseButton.text, 400)
    scene.togglePlayPause()
    expect(hitOf(i.playPauseButton)).toEqual(new Rectangle(-240, -30, 240, 60))
    setPp(1000)
    scene.togglePlayPause()
    expect(hitOf(i.playPauseButton)).toEqual(new Rectangle(-240, -30, 240, 60))
    setPp(10)
    scene.togglePlayPause()
    expect(hitOf(i.playPauseButton)).toEqual(new Rectangle(-240, -30, 240, 60))
    const setPrev = stubWidth(i.prevButton.text, 500)
    setLanguage('en')
    expect(hitOf(i.prevButton)).toEqual(new Rectangle(-140, -30, 140, 60))
    setPrev(20)
    setLanguage('ja')
    expect(hitOf(i.prevButton)).toEqual(new Rectangle(-140, -30, 140, 60))
    expectAllFloors(scene)
  })

  it('QA340-P08: 言語往復・ラベル往復・setReplay 繰り返しでも判定は不変 (冪等性ピン)', () => {
    const scene = makeScene(true, true)
    const first = snapshotHits(scene)
    expectAllFloors(scene)
    scene.togglePlayPause()
    scene.togglePlayPause()
    expect(snapshotHits(scene)).toEqual(first)
    setLanguage('en')
    setLanguage('ja')
    expect(snapshotHits(scene)).toEqual(first)
    scene.setReplay(
      [stateWith(0)],
      [[stateWith(70)], [stateWith(140)]],
      vi.fn()
    )
    scene.setReplay(
      [stateWith(0)],
      [[stateWith(70)], [stateWith(140)]],
      vi.fn()
    )
    expect(snapshotHits(scene)).toEqual(first)
    expectAllFloors(scene)
  })

  it('QA340-P09: width stub なし (jsdom 実挙動) では全ボタンの判定は下限 (140/240) のまま', () => {
    const scene = makeScene()
    const i = ints(scene)
    expect(hitOf(i.prevButton)).toEqual(new Rectangle(-140, -30, 140, 60))
    expect(hitOf(i.playPauseButton)).toEqual(new Rectangle(-240, -30, 240, 60))
    expect(hitOf(i.nextButton)).toEqual(new Rectangle(-140, -30, 140, 60))
    expect(hitOf(i.kifuButton)).toEqual(new Rectangle(-140, -30, 140, 60))
  })

  it('QA340-P10: ボタン Text の width 読み取りが、setReplay→一時停止切替→言語切替→対戦 setReplay の全操作を通じて 0 回 (判定幅決定は Text.width を読まない)', () => {
    // 本テストは console 出力ゼロの契約を持たない。共有部品
    // NixieScoreDisplay.refreshMovesRow のフォールバック実測読みに
    // 由来する console 出力が #340 以前から既存挙動として残っており
    // (今回の対象外)、console 契約で縛ると無関係なノイズで落ちる。
    // 代わりに「判定幅決定が Text.width を読まない」こと自体を、
    // 各ボタン Text の width getter への読み取りカウンタで直接固定する。
    const scene = makeScene(false)
    const readCounts = new Map<string, number>()
    for (const { button } of buttonsWithFloor(scene)) {
      const key = button.text.text
      readCounts.set(key, 0)
      Object.defineProperty(button.text, 'width', {
        configurable: true,
        get: () => {
          readCounts.set(key, (readCounts.get(key) ?? 0) + 1)
          return 0
        },
      })
    }
    scene.setReplay([stateWith(0)], [[stateWith(70)], [stateWith(140)]])
    scene.togglePlayPause()
    scene.togglePlayPause()
    setLanguage('en')
    setLanguage('ja')
    scene.setReplay(
      [stateWith(0), stateWith(0)],
      [[stateWith(10), stateWith(20)]]
    )
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    for (const [label, count] of readCounts) {
      expect(count, `ボタン "${label}" の width 読み取り回数`).toBe(0)
    }
    expectAllFloors(scene)
  })

  it('QA340-P11: 実測最大表示幅の定数値そのものをピンする (値の誤り・rowHitWidthPx 呼び出し削除の変異を落とす)', () => {
    // 定数が未 export だった間は、定数を誤値にする変異も
    // rowHitWidthPx 呼び出しを消す変異も、判定が下限のまま変わらない
    // ため全テストを通過しうる状態だった (レビュー指摘 S4)。
    // export された定数の値を直接固定し、あわせて「現行では
    // 判定 = 下限」という仕様の前提条件 (全定数が下限未満) も固定する。
    // 将来フォント変更で実測が下限を超えたら本ピンが落ち、
    // max() 側 (下限の見直し) を促す。
    expect(PREV_BUTTON_MAX_DISPLAY_WIDTH_PX).toBe(129.1)
    expect(NEXT_BUTTON_MAX_DISPLAY_WIDTH_PX).toBe(129.6)
    expect(PLAY_PAUSE_BUTTON_MAX_DISPLAY_WIDTH_PX).toBe(206.9)
    expect(PLAY_PAUSE_BUTTON_BATTLE_MAX_DISPLAY_WIDTH_PX).toBe(120.0)
    expect(KIFU_BUTTON_MAX_DISPLAY_WIDTH_PX).toBe(117.4)
    expect(PREV_BUTTON_MAX_DISPLAY_WIDTH_PX).toBeLessThan(140)
    expect(NEXT_BUTTON_MAX_DISPLAY_WIDTH_PX).toBeLessThan(140)
    expect(PLAY_PAUSE_BUTTON_MAX_DISPLAY_WIDTH_PX).toBeLessThan(240)
    expect(PLAY_PAUSE_BUTTON_BATTLE_MAX_DISPLAY_WIDTH_PX).toBeLessThan(240)
    expect(KIFU_BUTTON_MAX_DISPLAY_WIDTH_PX).toBeLessThan(140)
  })
})

// ----------------------------------------------------------------------
// Issue #345: 動画行・録画フロー (テスト設計書 N345-RP 系)。
// Issue #352 で自動エンコード化に伴い全面読み替え: エンコードは
// setReplay で自動開始し、完了した Blob はシーンが保持する
// (ready)。動画行は状態表示 (動画 / 作成中 / 保存 / シェア) と
// 導線を兼ね、手動操作 (一時停止 / 再生・前へ・次へ) はエンコード
// 取消 (破棄) になる。
// レコーダは ReplayVideoRecorderLike のフェイクを注入する。フェイクの
// stop() は録画終了通知と完了受け渡し (saves + wireTo 経由で
// シーンの acceptEncodedVideo へ) を同期で発火させる (実レコーダの
// onstop → onComplete に相当する観測 seam)。abort() は受け渡し
// なしで終了通知だけを発火させる。
// `asyncStop: true` のフェイクは実 MediaRecorder の非同期停止を
// 再現する: stop() / abort() 直後は録画中のままで、completeStop()
// で初めて完了 (破棄の場合は受け渡しなし) と終了通知が来る
// (RP-15 / RP-22 が使う)。
// ----------------------------------------------------------------------

import type { ReplayVideoRecorderLike } from '../replay/videoRecorder'
import type { ReplayVideoShareLike } from '../replay/videoShare'
import type { SoundManager } from '../audio/SoundManager'
import type { ComputedMoveOutcome } from '../kifu/replay'

/** フェイクが完了受け渡しでシーンへ渡す動画のファイル名。 */
const FAKE_VIDEO_FILENAME = 'amanuma-replay-20261219-030405.webm'

interface FakeRecorder {
  recorder: ReplayVideoRecorderLike
  start: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
  abort: ReturnType<typeof vi.fn>
  saves: ReturnType<typeof vi.fn>
  setStartResult: (v: boolean) => void
  /** 非同期停止フェイク (asyncStop) で保留中の停止を完了させる。 */
  completeStop: () => void
  /**
   * 録画中エラーの再現 (N352-QA-16 用 seam): 実レコーダの
   * onerror 後始末相当に、受け渡しなしでエラー通知 → 終了通知の
   * 順 (実レコーダの発火順序) に発火させて録画を畳む。
   */
  failWithError: () => void
  /**
   * main.ts の onComplete 配線相当: 完了 Blob の受け渡し先を
   * シーンの acceptEncodedVideo へつなぐ。
   */
  wireTo: (scene: ReplayScene) => void
  /**
   * 任意の世代番号で完了受け渡しを直接届ける (Issue #352 世代
   * ガードのテスト用: 旧セッション由来の遅延完了の再現)。
   */
  deliverSession: (sessionId: number) => void
}

function makeFakeRecorder(
  opts: { supported?: boolean; order?: string[]; asyncStop?: boolean } = {}
): FakeRecorder {
  let recording = false
  let startResult = true
  let stopPending = false
  let pendingDiscard = false
  let sessionCounter = 0
  let activeSession = 0
  let deliver:
    | ((blob: Blob, filename: string, sessionId: number) => void)
    | null = null
  const endedListeners = new Set<() => void>()
  const notifyEnded = (): void => {
    for (const listener of [...endedListeners]) listener()
  }
  const errorListeners = new Set<(error: unknown) => void>()
  const notifyError = (error: unknown): void => {
    for (const listener of [...errorListeners]) listener(error)
  }
  const saves = vi.fn(() => {
    opts.order?.push('save')
  })
  const finishStop = (): void => {
    recording = false
    stopPending = false
    const discard = pendingDiscard
    pendingDiscard = false
    // 実レコーダと同じ順序: 終了通知 → 完了受け渡し (世代番号同伴)。
    notifyEnded()
    if (!discard) {
      saves()
      deliver?.(
        new Blob(['fake-video'], { type: 'video/webm' }),
        FAKE_VIDEO_FILENAME,
        activeSession
      )
    }
  }
  const start = vi.fn(() => {
    // 実レコーダと同じく、録画中 (停止処理中 = onstop 未着を含む)
    // の start は失敗する (N352-QA-01 / QA-02 が使う)。
    if (recording) return false
    if (!startResult) return false
    recording = true
    activeSession = ++sessionCounter
    return true
  })
  const stop = vi.fn(() => {
    if (!recording) return
    if (opts.asyncStop) {
      // 実 MediaRecorder 相当: stop() 直後は録画中のままで、停止の
      // 完了 (受け渡し + 終了通知) は completeStop() で後から来る。
      // 停止処理中の再 stop は実ラッパの二重委譲ガード相当に no-op。
      if (stopPending) return
      stopPending = true
      pendingDiscard = false
      return
    }
    finishStop()
  })
  const abort = vi.fn(() => {
    if (!recording) return
    if (opts.asyncStop) {
      // 破棄停止も onstop 経由で完了する (受け渡しは起きない)。
      stopPending = true
      pendingDiscard = true
      return
    }
    recording = false
    notifyEnded()
  })
  const completeStop = (): void => {
    if (!stopPending) return
    finishStop()
  }
  const failWithError = (): void => {
    if (!recording) return
    // 実レコーダのエラー後始末相当: 状態を畳み、受け渡しなしで
    // エラー通知 → 終了通知の順に発火させる (保留中の停止も
    // 打ち切る)。
    recording = false
    stopPending = false
    pendingDiscard = false
    notifyError(new Error('fake recorder error'))
    notifyEnded()
  }
  return {
    recorder: {
      isSupported: () => opts.supported ?? true,
      isRecording: () => recording,
      sessionId: () => activeSession,
      start,
      stop,
      abort,
      onRecordingEnded: (listener: () => void) => {
        endedListeners.add(listener)
        return () => {
          endedListeners.delete(listener)
        }
      },
      onRecordingError: (listener: (error: unknown) => void) => {
        errorListeners.add(listener)
        return () => {
          errorListeners.delete(listener)
        }
      },
    },
    start,
    stop,
    abort,
    saves,
    setStartResult: (v: boolean) => {
      startResult = v
    },
    completeStop,
    failWithError,
    wireTo: (scene: ReplayScene) => {
      deliver = (blob, filename, sessionId) =>
        scene.acceptEncodedVideo(blob, filename, sessionId)
    },
    deliverSession: (sessionId: number) => {
      deliver?.(
        new Blob(['fake-video'], { type: 'video/webm' }),
        FAKE_VIDEO_FILENAME,
        sessionId
      )
    },
  }
}

interface Replay345Internals {
  prevButton: ControlButton
  playPauseButton: ControlButton
  nextButton: ControlButton
}

const internals345Of = (s: ReplayScene): Replay345Internals =>
  s as unknown as Replay345Internals

function outcome(cleared: number, chains: number): ComputedMoveOutcome {
  return { cleared, chains, score: 0, garbageSent: 0, garbageDropped: [] }
}

describe('ReplayScene の動画行・録画フロー (Issue #345)', () => {
  const scenes: ReplayScene[] = []

  beforeEach(() => {
    localStorage.clear()
    setLanguage('ja')
  })

  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
    setLanguage('ja')
    localStorage.clear()
  })

  function makeScene(
    opts: {
      fake?: FakeRecorder
      onExit?: () => void
      noRecorder?: boolean
      videoShare?: ReplayVideoShareLike
      onDownloadVideo?: (blob: Blob, filename: string) => void
    } = {}
  ): ReplayScene {
    const fake = opts.noRecorder ? undefined : (opts.fake ?? makeFakeRecorder())
    const scene = new ReplayScene({
      onExit: opts.onExit ?? vi.fn(),
      videoRecorder: fake?.recorder,
      videoShare: opts.videoShare,
      onDownloadVideo: opts.onDownloadVideo,
    })
    // main.ts の onComplete 配線相当 (完了 Blob はシーンが保持する)。
    fake?.wireTo(scene)
    scenes.push(scene)
    return scene
  }

  /** 3 ステップのリプレイをセットする。 */
  function threeStep(
    scene: ReplayScene,
    onKifuYaml?: () => void,
    outcomes?: readonly ComputedMoveOutcome[]
  ): void {
    scene.setReplay(
      [stateWith(0)],
      [[stateWith(70)], [stateWith(140)]],
      onKifuYaml,
      outcomes
    )
  }

  function tapVideo(scene: ReplayScene): void {
    scene.videoRecordButton.text.emit('pointertap', stubPointerEvent)
  }

  function tapTitle(scene: ReplayScene): void {
    const label = scene.backButton.children.find(c => c instanceof Text) as Text
    label.emit('pointertap', stubPointerEvent)
  }

  function stackYs(scene: ReplayScene, includeKifu: boolean): number[] {
    const ints = internals345Of(scene)
    const buttons: ControlButton[] = []
    if (scene.hasVideoRecording) buttons.push(scene.videoRecordButton)
    if (includeKifu) buttons.push(scene.kifuDownloadButton)
    buttons.push(ints.prevButton, ints.playPauseButton, ints.nextButton)
    return buttons.map(b => b.container.y)
  }

  it('N345-RP-01: 対応時は動画行が出て、setReplay で自動開始されラベル「作成中」がちょうど 1 つで getter と一致する (Issue #352)', () => {
    const fake = makeFakeRecorder()
    const scene = makeScene({ fake })
    threeStep(scene)
    expect(scene.hasVideoRecording).toBe(true)
    expect(scene.videoRecordButton.container.visible).toBe(true)
    // リプレイを開いた時点でエンコードが自動開始している。
    expect(fake.start).toHaveBeenCalledTimes(1)
    expect(scene.isVideoRecording).toBe(true)
    expect(scene.videoState).toBe('encoding')
    expect(scene.videoRecordButton.text.text).toBe('作成中')
    const matches = collectTexts(scene).filter(t => t.text === '作成中')
    expect(matches).toHaveLength(1)
    expect(matches[0]).toBe(scene.videoRecordButton.text)
  })

  it('N345-RP-02: 未対応 / 注入なしでは動画行を出さず、スタックは従来の行数のまま (棋譜ありでは Issue #354 の追加間隔込みの y、棋譜なしでは従来の y)', () => {
    // 注入なし。
    const plain = makeScene({ noRecorder: true })
    threeStep(plain)
    expect(plain.hasVideoRecording).toBe(false)
    expect(plain.videoRecordButton.container.visible).toBe(false)
    expect(stackYs(plain, false)).toEqual([147, 207, 267])
    // 不可視行の Text は常駐するが親コンテナが不可視 (棋譜行と同じ)。
    const videoTexts = collectTexts(plain).filter(t => t.text === '動画')
    expect(videoTexts).toHaveLength(1)
    expect(videoTexts[0].parent?.visible).toBe(false)

    // 未対応フェイク + 棋譜あり: 4 行のまま、start も呼ばれない。
    // 棋譜行の y は Issue #354 の追加間隔ぶん (Issue #370 で 30px)
    // 上がった 57、下 3 行は不変。
    const unsupportedFake = makeFakeRecorder({ supported: false })
    const unsupported = makeScene({ fake: unsupportedFake })
    threeStep(unsupported, vi.fn())
    expect(unsupported.hasVideoRecording).toBe(false)
    expect(unsupported.videoRecordButton.container.visible).toBe(false)
    expect(unsupportedFake.start).not.toHaveBeenCalled()
    expect(stackYs(unsupported, true)).toEqual([57, 147, 207, 267])
  })

  it('N345-RP-03: スタック位置は最上段で、棋譜ありでは 5 行 y=[-3,57,147,207,267]、下 3 行の y は不変 (Issue #354 で棋譜→前への境界だけ追加間隔、Issue #370 で +30px、上 2 行が上へずれる)', () => {
    const scene = makeScene()
    threeStep(scene, vi.fn())
    const ints = internals345Of(scene)
    const buttons = [
      scene.videoRecordButton,
      scene.kifuDownloadButton,
      ints.prevButton,
      ints.playPauseButton,
      ints.nextButton,
    ]
    // Issue #352: setReplay でエンコードが自動開始しているため、
    // 動画行のラベルは「作成中」。
    expect(buttons.map(b => b.text.text)).toEqual([
      '作成中',
      '棋譜',
      '前へ',
      '一時停止',
      '次へ',
    ])
    expect(buttons.map(b => b.container.y)).toEqual([-3, 57, 147, 207, 267])
    for (const b of buttons) expect(b.container.x).toBe(392)
    const stack = replayControlsStack(VIEW_W, VIEW_H, 60, 5, {
      extraGapPx: KIFU_PREV_EXTRA_GAP_PX,
      extraGapBeforeIndex: 2,
    })
    expect(buttons.map(b => b.container.y)).toEqual(stack.rowCenterYs)
  })

  it('N345-RP-04: 棋譜なしでは 4 行 y=[87,147,207,267] で、既存 3 行の y は不変', () => {
    const scene = makeScene()
    threeStep(scene)
    expect(stackYs(scene, false)).toEqual([87, 147, 207, 267])
    const ints = internals345Of(scene)
    expect(
      [ints.prevButton, ints.playPauseButton, ints.nextButton].map(
        b => b.container.y
      )
    ).toEqual([147, 207, 267])
  })

  it('P354-RP-01: 棋譜行がある場合、隣接間隔は棋譜→前へだけ 60+30=90px で、それ以外は全て 60px のまま (Issue #354、Issue #370)', () => {
    const scene = makeScene()
    threeStep(scene, vi.fn())
    const ys = stackYs(scene, true)
    expect(ys).toEqual([-3, 57, 147, 207, 267])
    const gaps = ys.slice(1).map((y, i) => y - ys[i])
    // 上→下: 動画→棋譜 60 / 棋譜→前へ 90 / 前へ→一時停止 60 /
    // 一時停止→次へ 60。広がるのは棋譜→前への境界だけ。
    expect(gaps).toEqual([60, 90, 60, 60])
    expect(KIFU_PREV_EXTRA_GAP_PX).toBe(30)
    expect(gaps[1]).toBe(60 + KIFU_PREV_EXTRA_GAP_PX)
  })

  it('P354-RP-02: 棋譜行が無い場合 (動画のみ / ハイライトのみ / 下 3 行のみ) のレイアウトは従来と完全同一 (Issue #354)', () => {
    // 動画のみ: 4 行とも従来の一律 60px ピッチ。
    const videoOnly = makeScene()
    threeStep(videoOnly)
    const videoYs = stackYs(videoOnly, false)
    expect(videoYs).toEqual([87, 147, 207, 267])
    expect(videoYs).toEqual(
      replayControlsStack(VIEW_W, VIEW_H, 60, 4).rowCenterYs
    )
    // ハイライトのみ (動画なし・棋譜なし): ハイライト→前への
    // 間隔も広がらず、4 行とも従来通り。
    const highlightOnly = makeScene({ noRecorder: true })
    highlightOnly.setReplay(
      [stateWith(0)],
      [[stateWith(70)], [stateWith(140)]],
      undefined,
      undefined,
      { highlights: [hlOf()] }
    )
    const intsHl = internals345Of(highlightOnly)
    const hlYs = [
      highlightOnly.highlightsButton,
      intsHl.prevButton,
      intsHl.playPauseButton,
      intsHl.nextButton,
    ].map(b => b.container.y)
    expect(hlYs).toEqual([87, 147, 207, 267])
    // 下 3 行のみ: 従来通り。
    const plain = makeScene({ noRecorder: true })
    threeStep(plain)
    expect(stackYs(plain, false)).toEqual([147, 207, 267])
    expect(stackYs(plain, false)).toEqual(
      replayControlsStack(VIEW_W, VIEW_H, 60, 3).rowCenterYs
    )
  })

  it('P354-RP-03: 6 行フル構成 (動画+ハイライト+棋譜+下 3 行) では上 3 行だけが 30px 上へずれ、下 3 行は不変 (Issue #354)', () => {
    const scene = makeScene()
    scene.setReplay(
      [stateWith(0)],
      [[stateWith(70)], [stateWith(140)]],
      vi.fn(),
      undefined,
      { highlights: [hlOf()] }
    )
    const ints = internals345Of(scene)
    const buttons = [
      scene.videoRecordButton,
      scene.highlightsButton,
      scene.kifuDownloadButton,
      ints.prevButton,
      ints.playPauseButton,
      ints.nextButton,
    ]
    // Issue #352: setReplay でエンコードが自動開始しているため、
    // 動画行のラベルは「作成中」。
    expect(buttons.map(b => b.text.text)).toEqual([
      '作成中',
      'ハイライト',
      '棋譜',
      '前へ',
      '一時停止',
      '次へ',
    ])
    const ys = buttons.map(b => b.container.y)
    expect(ys).toEqual([-63, -3, 57, 147, 207, 267])
    // 追加間隔なしの純粋関数結果と比べると、上 3 行だけが
    // ちょうど KIFU_PREV_EXTRA_GAP_PX ぶん上で、下 3 行は一致する。
    const base = replayControlsStack(VIEW_W, VIEW_H, 60, 6).rowCenterYs
    expect(base).toEqual([-33, 27, 87, 147, 207, 267])
    expect(ys.slice(0, 3)).toEqual(
      base.slice(0, 3).map(y => y - KIFU_PREV_EXTRA_GAP_PX)
    )
    expect(ys.slice(3)).toEqual(base.slice(3))
    const stack = replayControlsStack(VIEW_W, VIEW_H, 60, 6, {
      extraGapPx: KIFU_PREV_EXTRA_GAP_PX,
      extraGapBeforeIndex: 3,
    })
    expect(ys).toEqual(stack.rowCenterYs)
  })

  it('N345-RP-05: シングルの動画行は 50px・共有スタイルで、判定幅は #340 方式の max(下限 140, 実測最大 263.0)、hover で対が切り替わる', () => {
    const scene = makeScene()
    threeStep(scene)
    const ints = internals345Of(scene)
    const video = scene.videoRecordButton
    expect(video.slotWidthPx).toBe(140)
    expect(video.text.style.fontSize).toBe(OPERABLE_FONT_SIZE_PX)
    expect(video.text.style.fontSize).toBe(50)
    expect(video.text.style).toBe(ints.prevButton.text.style)
    expect(video.text.style).toBe(video.baseStyle)
    expect(video.baseStyle.fontSize).toBe(50)
    expect(video.hoverStyle.fontSize).toBe(50)
    expect(video.text.eventMode).toBe('static')
    expect(video.text.cursor).toBe('pointer')
    expect(video.text.anchor.x).toBe(1)
    expect(video.text.anchor.y).toBe(0.5)
    // Issue #340 合流: 動画行の実測最大 263.0 (en 'ENCODING'、
    // Issue #352 で再実測) は下限 140 を超える唯一の行のため、
    // 判定幅はスロット幅ではなく VIDEO_BUTTON_MAX_DISPLAY_WIDTH_PX
    // になる。
    expect(video.text.hitArea).toEqual(
      new Rectangle(
        -VIDEO_BUTTON_MAX_DISPLAY_WIDTH_PX,
        -30,
        VIDEO_BUTTON_MAX_DISPLAY_WIDTH_PX,
        60
      )
    )
    video.text.emit('pointerover', {} as FederatedPointerEvent)
    expect(video.text.style).toBe(video.hoverStyle)
    expect(video.text.style.fontSize).toBe(50)
    video.text.emit('pointerout', {} as FederatedPointerEvent)
    expect(video.text.style).toBe(video.baseStyle)
  })

  it('N345-RP-06: 対戦の動画行は例外 20px で、全状態の最長ラベル (en ENCODING) が予算 108px 内の最大の整数 px である (Issue #352)', () => {
    // 予算: スタック右端 392 − P2 盤面右端 276 − 隙間 8 = 108px。
    const BUDGET_PX = 392 - 276 - 8
    expect(BUDGET_PX).toBe(108)
    // 50px 時点の実測 (ReplayScene.ts の導出): ja「動画」100.0 /
    // 「作成中」150.0 / 「保存」100.0 / 「シェア」150.0、
    // en「VIDEO」152.4 / 「ENCODING」263.0 / 「SAVE」124.0 /
    // 「SHARE」165.9。
    const widthsAt50 = [100.0, 150.0, 100.0, 150.0, 152.4, 263.0, 124.0, 165.9]
    const widest = Math.max(...widthsAt50)
    expect(widest * (20 / 50)).toBeLessThanOrEqual(BUDGET_PX)
    expect(widest * (21 / 50)).toBeGreaterThan(BUDGET_PX)
    expect(392 - widest * (20 / 50) - 276).toBeGreaterThanOrEqual(8)

    const scene = makeScene()
    scene.setReplay(
      [stateWith(0), stateWith(0)],
      [[stateWith(10), stateWith(20)]]
    )
    const video = scene.videoRecordButton
    expect(video.text.style.fontSize).toBe(20)
    expect(video.baseStyle.fontSize).toBe(20)
    expect(video.hoverStyle.fontSize).toBe(20)
    expect(video.text.style).toBe(video.baseStyle)
  })

  it('N345-RP-07: 対戦 → シングル → 対戦の差し替え往復で動画行の例外 (20px) が適用・解除され残留しない', () => {
    const scene = makeScene()
    scene.setReplay(
      [stateWith(0), stateWith(0)],
      [[stateWith(10), stateWith(20)]]
    )
    const video = scene.videoRecordButton
    expect(video.text.style.fontSize).toBe(20)
    expect(video.baseStyle.fontSize).toBe(20)
    expect(video.hoverStyle.fontSize).toBe(20)
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    expect(video.text.style.fontSize).toBe(50)
    expect(video.baseStyle.fontSize).toBe(50)
    expect(video.hoverStyle.fontSize).toBe(50)
    scene.setReplay(
      [stateWith(0), stateWith(0)],
      [[stateWith(10), stateWith(20)]]
    )
    expect(video.text.style.fontSize).toBe(20)
    expect(video.baseStyle.fontSize).toBe(20)
    expect(video.hoverStyle.fontSize).toBe(20)
  })

  it('N345-RP-08: hover 中の setReplay 差し替えでも動画行の hover グローが落ちない', () => {
    const scene = makeScene()
    threeStep(scene)
    const video = scene.videoRecordButton
    video.text.emit('pointerover', {} as FederatedPointerEvent)
    expect(video.text.style).toBe(video.hoverStyle)
    scene.setReplay(
      [stateWith(0), stateWith(0)],
      [[stateWith(10), stateWith(20)]]
    )
    expect(video.baseStyle.fontSize).toBe(20)
    expect(video.text.style).toBe(video.hoverStyle)
    expect(video.text.style.fontSize).toBe(20)
    video.text.emit('pointerout', {} as FederatedPointerEvent)
    expect(video.text.style).toBe(video.baseStyle)
    expect(video.text.style.fontSize).toBe(20)
  })

  it('N345-RP-09: エンコードは setReplay で自動開始し、step 0 + 自動再生 + ラベル「作成中」で start がちょうど 1 回呼ばれる (Issue #352)', () => {
    const fake = makeFakeRecorder()
    const scene = makeScene({ fake })
    threeStep(scene)
    expect(fake.start).toHaveBeenCalledTimes(1)
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(false)
    expect(internals345Of(scene).playPauseButton.text.text).toBe('一時停止')
    expect(scene.videoRecordButton.text.text).toBe('作成中')
    expect(scene.isVideoRecording).toBe(true)
    expect(scene.videoState).toBe('encoding')
  })

  it('N345-RP-10: 待機状態からの動画行タップは最終ステップ表示中からでも頭 (step 0) からエンコードを開始する (Issue #352)', () => {
    const fake = makeFakeRecorder()
    const scene = makeScene({ fake })
    threeStep(scene)
    // エンコード中のタップで取消して待機に戻す。
    tapVideo(scene)
    expect(fake.abort).toHaveBeenCalledTimes(1)
    expect(scene.videoState).toBe('idle')
    expect(scene.videoRecordButton.text.text).toBe('動画')
    // 最終ステップまで自動再生で進める。
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(2)
    // タップで step 0 から再びエンコードが始まる。
    tapVideo(scene)
    expect(fake.start).toHaveBeenCalledTimes(2)
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(false)
    expect(scene.isVideoRecording).toBe(true)
    expect(scene.videoRecordButton.text.text).toBe('作成中')
  })

  it('N345-RP-11: ready では動画行タップで保持 Blob をダウンロードし、保持は続いて繰り返し保存できる (Issue #352)', () => {
    const fake = makeFakeRecorder()
    const onDownloadVideo = vi.fn()
    const scene = makeScene({ fake, onDownloadVideo })
    threeStep(scene)
    // 放置して全編エンコードを完了させる (末尾 + 1 インターバル)。
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(fake.stop).toHaveBeenCalledTimes(1)
    expect(fake.saves).toHaveBeenCalledTimes(1)
    expect(scene.videoState).toBe('ready')
    expect(scene.hasEncodedVideo).toBe(true)
    // 共有未注入の環境ではラベルは「保存」(ダウンロード導線)。
    expect(scene.videoRecordButton.text.text).toBe('保存')
    tapVideo(scene)
    expect(onDownloadVideo).toHaveBeenCalledTimes(1)
    const [blob, filename] = onDownloadVideo.mock.calls[0] as [Blob, string]
    expect(blob).toBeInstanceOf(Blob)
    expect(filename).toBe(FAKE_VIDEO_FILENAME)
    // ダウンロードしても保持は続き、もう一度保存できる。
    expect(scene.videoState).toBe('ready')
    tapVideo(scene)
    expect(onDownloadVideo).toHaveBeenCalledTimes(2)
    expect(onDownloadVideo.mock.calls[1][0]).toBe(blob)
  })

  it('N345-RP-12: 自動完了は最終ステップ到達直後ではなく、そこから 1 インターバル経過した時点で 1 回だけ起き、ready になる (Issue #352)', () => {
    const fake = makeFakeRecorder()
    const scene = makeScene({ fake })
    threeStep(scene)
    // 400ms 刻みで最終ステップへ到達させる (自動開始済み)。
    scene.update(400)
    scene.update(400)
    expect(scene.currentStep).toBe(1)
    scene.update(400)
    scene.update(400)
    expect(scene.currentStep).toBe(2)
    // 到達直後 (tail 400ms) ではまだ完了しない。
    expect(fake.saves).not.toHaveBeenCalled()
    expect(scene.isVideoRecording).toBe(true)
    scene.update(399)
    expect(fake.saves).not.toHaveBeenCalled()
    // 到達から 1 インターバル (800ms) で完了し ready になる。
    scene.update(1)
    expect(fake.stop).toHaveBeenCalledTimes(1)
    expect(fake.saves).toHaveBeenCalledTimes(1)
    expect(scene.videoState).toBe('ready')
    expect(scene.videoRecordButton.text.text).toBe('保存')
    expect(scene.isVideoRecording).toBe(false)
    scene.update(10_000)
    expect(fake.saves).toHaveBeenCalledTimes(1)
  })

  it('N345-RP-13: 最終到達前はどれだけ経っても自動完了しない (Issue #352)', () => {
    const fake = makeFakeRecorder()
    const scene = makeScene({ fake })
    threeStep(scene)
    // 1 回の update では 1 手しか進まないため、大きな update でも
    // 末尾到達前は完了しない。
    scene.update(100_000)
    expect(scene.currentStep).toBe(1)
    expect(fake.saves).not.toHaveBeenCalled()
    expect(scene.isVideoRecording).toBe(true)
    expect(scene.videoState).toBe('encoding')
  })

  it('N345-RP-14: 初期局面だけのリプレイでも自動開始から 1 インターバルで自動完了し ready になる (Issue #352)', () => {
    const fake = makeFakeRecorder()
    const scene = makeScene({ fake })
    scene.setReplay([stateWith(0)], [])
    expect(scene.stepCount).toBe(1)
    // 開いた時点で自動開始している。
    expect(fake.start).toHaveBeenCalledTimes(1)
    expect(scene.isVideoRecording).toBe(true)
    expect(fake.saves).not.toHaveBeenCalled()
    scene.update(400)
    expect(fake.saves).not.toHaveBeenCalled()
    scene.update(400)
    expect(fake.stop).toHaveBeenCalledTimes(1)
    expect(fake.saves).toHaveBeenCalledTimes(1)
    expect(scene.videoState).toBe('ready')
    expect(scene.isVideoRecording).toBe(false)
  })

  it('N345-RP-15: エンコード中の離脱 (もどる / Esc) では破棄停止してから onExit が発火し、停止完了後も受け渡しは起きない (Issue #352)', () => {
    const fake = makeFakeRecorder({ asyncStop: true })
    const onExit = vi.fn()
    const scene = makeScene({ fake, onExit })
    threeStep(scene)
    expect(scene.isVideoRecording).toBe(true)
    tapTitle(scene)
    // 破棄停止を開始してから onExit が発火する。
    expect(fake.abort).toHaveBeenCalledTimes(1)
    expect(fake.stop).not.toHaveBeenCalled()
    expect(onExit).toHaveBeenCalledTimes(1)
    expect(fake.saves).not.toHaveBeenCalled()
    // 停止完了 (onstop) 後も破棄のため受け渡しは起きない。
    fake.completeStop()
    expect(fake.saves).not.toHaveBeenCalled()
    expect(scene.hasEncodedVideo).toBe(false)

    // Esc (cancel) 経由でも同じ。
    const fake2 = makeFakeRecorder({ asyncStop: true })
    const onExit2 = vi.fn()
    const scene2 = makeScene({ fake: fake2, onExit: onExit2 })
    threeStep(scene2)
    const kb = fakeKeyboard()
    const unsub = scene2.attachInputs(kb.keyboard)
    kb.dispatch('cancel')
    unsub()
    expect(fake2.abort).toHaveBeenCalledTimes(1)
    expect(onExit2).toHaveBeenCalledTimes(1)
    fake2.completeStop()
    expect(fake2.saves).not.toHaveBeenCalled()
    expect(scene2.hasEncodedVideo).toBe(false)
  })

  it('N345-RP-16: setReplay 差し替えでは旧エンコードが破棄され、新リプレイは自動開始で始まり、ready の保持も差し替えで破棄される (Issue #352)', () => {
    const fake = makeFakeRecorder()
    const scene = makeScene({ fake })
    threeStep(scene)
    expect(scene.isVideoRecording).toBe(true)
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    expect(fake.abort).toHaveBeenCalledTimes(1)
    expect(fake.saves).not.toHaveBeenCalled()
    // 新リプレイ側で自動開始が改めて呼ばれる。
    expect(fake.start).toHaveBeenCalledTimes(2)
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(false)
    expect(scene.isVideoRecording).toBe(true)
    expect(scene.videoRecordButton.text.text).toBe('作成中')
    // ready まで進めてから差し替えると、保持中の動画も破棄され、
    // 新リプレイのエンコードが始まる。
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.videoState).toBe('ready')
    expect(scene.hasEncodedVideo).toBe(true)
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    expect(scene.hasEncodedVideo).toBe(false)
    expect(scene.videoState).toBe('encoding')
  })

  it('N345-RP-16 (asyncStop バリアント): 非同期停止フェイクでも差し替えで旧エンコードが破棄され、旧 onstop 後に新リプレイが自動開始し、ready の保持も差し替えで破棄される (Issue #352、レビュー M1)', () => {
    const fake = makeFakeRecorder({ asyncStop: true })
    const scene = makeScene({ fake })
    threeStep(scene)
    expect(scene.isVideoRecording).toBe(true)
    // 差し替え直後は旧レコーダの停止処理中のため新 start は失敗し、
    // 自動開始は保留される (start は試行として数える)。
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    expect(fake.abort).toHaveBeenCalledTimes(1)
    expect(fake.saves).not.toHaveBeenCalled()
    expect(fake.start).toHaveBeenCalledTimes(2)
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(false)
    // 旧 onstop 到着で保留が再試行され、新リプレイのエンコードが
    // 自動で始まる。
    fake.completeStop()
    expect(fake.start).toHaveBeenCalledTimes(3)
    expect(scene.isVideoRecording).toBe(true)
    expect(scene.videoRecordButton.text.text).toBe('作成中')
    // ready まで進めてから差し替えると、保持中の動画も破棄され、
    // 新リプレイのエンコードが (レコーダは idle のため即座に)
    // 始まる。
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    fake.completeStop()
    expect(scene.videoState).toBe('ready')
    expect(scene.hasEncodedVideo).toBe(true)
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    expect(scene.hasEncodedVideo).toBe(false)
    expect(scene.videoState).toBe('encoding')
  })

  it('N345-RP-17: 自動開始が失敗すると待機状態のままで、復旧後の動画行タップで開始できる (Issue #352)', () => {
    const fake = makeFakeRecorder()
    fake.setStartResult(false)
    const scene = makeScene({ fake })
    threeStep(scene)
    expect(fake.start).toHaveBeenCalledTimes(1)
    expect(scene.isVideoRecording).toBe(false)
    expect(scene.videoState).toBe('idle')
    expect(scene.videoRecordButton.text.text).toBe('動画')
    // setReplay 自体の再生状態は通常通り (step 0・自動再生)。
    expect(scene.currentStep).toBe(0)
    expect(scene.isPaused).toBe(false)
    expect(fake.saves).not.toHaveBeenCalled()
    // 復旧後のタップでは通常どおり開始できる。
    fake.setStartResult(true)
    tapVideo(scene)
    expect(fake.start).toHaveBeenCalledTimes(2)
    expect(scene.isVideoRecording).toBe(true)
    expect(scene.videoRecordButton.text.text).toBe('作成中')
  })

  it('N345-RP-18: エンコード中の手動ステップ / ポーズ操作はエンコード取消 (破棄) になり、操作自体は通常通り効く (Issue #352)', () => {
    const fake = makeFakeRecorder()
    const scene = makeScene({ fake })
    threeStep(scene)
    expect(scene.isVideoRecording).toBe(true)
    // 次へ: 取消 + 自動ポーズでその手に留まる。
    scene.stepForward()
    expect(fake.abort).toHaveBeenCalledTimes(1)
    expect(scene.isVideoRecording).toBe(false)
    expect(scene.videoState).toBe('idle')
    expect(scene.videoRecordButton.text.text).toBe('動画')
    expect(scene.currentStep).toBe(1)
    expect(scene.isPaused).toBe(true)
    expect(fake.saves).not.toHaveBeenCalled()
    // 手動で再開 → 一時停止トグルでも取消になる。
    tapVideo(scene)
    expect(scene.isVideoRecording).toBe(true)
    scene.togglePlayPause()
    expect(fake.abort).toHaveBeenCalledTimes(2)
    expect(scene.isVideoRecording).toBe(false)
    expect(scene.isPaused).toBe(true)
    // 手動で再開 → 前へでも取消になる。
    tapVideo(scene)
    expect(scene.isVideoRecording).toBe(true)
    scene.stepBack()
    expect(fake.abort).toHaveBeenCalledTimes(3)
    expect(scene.isVideoRecording).toBe(false)
    expect(fake.saves).not.toHaveBeenCalled()
  })

  it('N345-RP-19: 言語切替は待機 (動画 ⇄ VIDEO)・エンコード中 (作成中 ⇄ ENCODING)・ready (保存 ⇄ SAVE) とも追随し、エンコードは止まらない (Issue #352)', () => {
    const fake = makeFakeRecorder()
    fake.setStartResult(false)
    const scene = makeScene({ fake })
    threeStep(scene)
    expect(scene.videoRecordButton.text.text).toBe('動画')
    setLanguage('en')
    expect(scene.videoRecordButton.text.text).toBe('VIDEO')
    setLanguage('ja')
    // エンコード中。
    fake.setStartResult(true)
    tapVideo(scene)
    expect(scene.videoRecordButton.text.text).toBe('作成中')
    setLanguage('en')
    expect(scene.videoRecordButton.text.text).toBe('ENCODING')
    expect(fake.abort).not.toHaveBeenCalled()
    expect(scene.isVideoRecording).toBe(true)
    // ready (共有未注入のため保存ラベル)。
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.videoState).toBe('ready')
    expect(scene.videoRecordButton.text.text).toBe('SAVE')
    setLanguage('ja')
    expect(scene.videoRecordButton.text.text).toBe('保存')
    // destroy 後の言語切替は例外がない (破棄済み Text は text が
    // null になるため、文言の不変はここでは観測しない)。
    scene.destroy()
    expect(() => setLanguage('en')).not.toThrow()
  })

  it('N345-RP-20: エンコード中に棋譜行をタップしてもエンコードは継続し、動画行の状態は棋譜行へ影響しない (Issue #352)', () => {
    const fake = makeFakeRecorder()
    const onKifuYaml = vi.fn()
    const scene = makeScene({ fake })
    threeStep(scene, onKifuYaml)
    const kifuY = scene.kifuDownloadButton.container.y
    expect(scene.isVideoRecording).toBe(true)
    scene.kifuDownloadButton.text.emit('pointertap', stubPointerEvent)
    expect(onKifuYaml).toHaveBeenCalledTimes(1)
    expect(fake.abort).not.toHaveBeenCalled()
    expect(scene.isVideoRecording).toBe(true)
    expect(scene.kifuDownloadButton.container.y).toBe(kifuY)
    expect(scene.kifuDownloadButton.text.text).toBe('棋譜')
  })

  it('N345-RP-21: エンコード中の destroy は例外なく、録画を破棄して残留しない (Issue #352)', () => {
    const fake = makeFakeRecorder()
    const scene = makeScene({ fake })
    threeStep(scene)
    expect(scene.isVideoRecording).toBe(true)
    expect(() => scene.destroy()).not.toThrow()
    expect(fake.abort).toHaveBeenCalledTimes(1)
    expect(fake.saves).not.toHaveBeenCalled()
    expect(scene.isVideoRecording).toBe(false)
  })

  it('N345-RP-22: 非同期停止では完了停止直後はラベル「作成中」のままで、完了通知後に ready (「保存」) へ変わる (Issue #352)', () => {
    const fake = makeFakeRecorder({ asyncStop: true })
    const scene = makeScene({ fake })
    threeStep(scene)
    expect(scene.isVideoRecording).toBe(true)
    expect(scene.videoRecordButton.text.text).toBe('作成中')
    // 末尾 + 1 インターバルで完了停止が始まるが、実 MediaRecorder
    // では onstop まで録画中のまま。
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(fake.stop).toHaveBeenCalledTimes(1)
    expect(scene.isVideoRecording).toBe(true)
    expect(fake.saves).not.toHaveBeenCalled()
    expect(scene.videoRecordButton.text.text).toBe('作成中')
    // 停止が実際に完了した (終了通知 + 受け渡し) 時点で ready に
    // なり、ラベルが「保存」へ変わる。
    fake.completeStop()
    expect(fake.saves).toHaveBeenCalledTimes(1)
    expect(scene.isVideoRecording).toBe(false)
    expect(scene.videoState).toBe('ready')
    expect(scene.videoRecordButton.text.text).toBe('保存')
  })

  it('N345-RP-23: 共有できる環境では ready のラベルが「シェア」になり、タップで共有が呼ばれ、シート表示中の再タップは無視され、キャンセルでも ready のまま (Issue #352)', async () => {
    const fake = makeFakeRecorder()
    const shareGate: {
      resolve: (() => void) | null
      reject: ((error: unknown) => void) | null
    } = { resolve: null, reject: null }
    const shareFile = vi.fn(
      (_blob: Blob, _filename: string): Promise<void> =>
        new Promise<void>((resolve, reject) => {
          shareGate.resolve = resolve
          shareGate.reject = reject
        })
    )
    const videoShare: ReplayVideoShareLike = {
      canShareFile: () => true,
      shareFile,
    }
    const onDownloadVideo = vi.fn()
    const scene = makeScene({ fake, videoShare, onDownloadVideo })
    threeStep(scene)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.videoState).toBe('ready')
    expect(scene.videoRecordButton.text.text).toBe('シェア')
    // タップで共有が保持 Blob とファイル名で呼ばれる
    // (ダウンロードには倒れない)。
    tapVideo(scene)
    expect(shareFile).toHaveBeenCalledTimes(1)
    expect(shareFile.mock.calls[0][0]).toBeInstanceOf(Blob)
    expect(shareFile.mock.calls[0][1]).toBe(FAKE_VIDEO_FILENAME)
    expect(onDownloadVideo).not.toHaveBeenCalled()
    // シート表示中 (共有 promise 未解決) の再タップは再入しない。
    tapVideo(scene)
    expect(shareFile).toHaveBeenCalledTimes(1)
    // キャンセル (AbortError) でも ready のまま保持が続く。
    const abortError = new Error('cancelled')
    abortError.name = 'AbortError'
    shareGate.reject?.(abortError)
    await Promise.resolve()
    await Promise.resolve()
    expect(scene.videoState).toBe('ready')
    expect(scene.videoRecordButton.text.text).toBe('シェア')
    // 決着後は再び共有できる。
    tapVideo(scene)
    expect(shareFile).toHaveBeenCalledTimes(2)
    shareGate.resolve?.()
    await Promise.resolve()
    expect(scene.videoState).toBe('ready')
  })

  it('N345-RP-24: 世代ガード: setReplay 差し替えを跨いだ旧セッションの遅延完了は保持せず、新セッションの完了だけを受け入れる (Issue #352)', () => {
    const fake = makeFakeRecorder()
    const scene = makeScene({ fake })
    threeStep(scene)
    // 世代 1 がエンコード中。
    expect(fake.recorder.sessionId()).toBe(1)
    expect(scene.videoState).toBe('encoding')
    // 差し替えで世代 2 のエンコードが始まる。
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    expect(fake.recorder.sessionId()).toBe(2)
    expect(scene.videoState).toBe('encoding')
    // 世代 1 由来の遅延完了が届いても、保持せず・ready 化せず・
    // ラベルにも影響しない (黙って捨てる)。
    fake.deliverSession(1)
    expect(scene.hasEncodedVideo).toBe(false)
    expect(scene.videoState).toBe('encoding')
    expect(scene.videoRecordButton.text.text).toBe('作成中')
    // 世代 2 の完了は通常どおり受け入れる。
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.videoState).toBe('ready')
    expect(scene.hasEncodedVideo).toBe(true)
    expect(scene.videoRecordButton.text.text).toBe('保存')
    // 受け入れは 1 セッションにつき 1 回だけ: 同じ世代番号の
    // 再送も受け入れ直さない。
    fake.deliverSession(2)
    expect(scene.videoState).toBe('ready')
    expect(scene.hasEncodedVideo).toBe(true)
  })

  it('N345-RP-25: 世代ガード: 取消・離脱で破棄したセッションの遅延完了は保持せず、待機のまま (Issue #352)', () => {
    const fake = makeFakeRecorder()
    const onExit = vi.fn()
    const scene = makeScene({ fake, onExit })
    threeStep(scene)
    expect(fake.recorder.sessionId()).toBe(1)
    // 手動操作で取消 (破棄) した後に、その世代の遅延完了が
    // 届いても保持しない。
    scene.stepForward()
    expect(scene.videoState).toBe('idle')
    fake.deliverSession(1)
    expect(scene.hasEncodedVideo).toBe(false)
    expect(scene.videoState).toBe('idle')
    expect(scene.videoRecordButton.text.text).toBe('動画')
    // 再開した世代 2 を離脱で破棄した場合も同じ。
    tapVideo(scene)
    expect(fake.recorder.sessionId()).toBe(2)
    expect(scene.videoState).toBe('encoding')
    tapTitle(scene)
    expect(onExit).toHaveBeenCalledTimes(1)
    fake.deliverSession(2)
    expect(scene.hasEncodedVideo).toBe(false)
    expect(scene.videoState).toBe('idle')
  })

  // ------------------------------------------------------------------
  // Issue #352 の race / 共有 / 境界の追加ピン (テスト設計 N352-QA 系)。
  // QA-19 (世代ガード) は実装と同時に N345-RP-24 / RP-25 が固定済み。
  // QA-18 は欠番: 対応する設計項目は存在しない (番号の振り直しはしない)。
  // ------------------------------------------------------------------

  it('N352-QA-01: 非同期の完了停止中 (onstop 未着) の setReplay 差し替えは旧停止を破棄へ格上げし、新 start はいったん失敗して保留され、旧 onstop 到着後に新リプレイのエンコードが自動で始まる (レビュー M1)', () => {
    const fake = makeFakeRecorder({ asyncStop: true })
    const scene = makeScene({ fake })
    threeStep(scene)
    // 末尾 + 1 インターバルで完了停止が始まる (onstop は未着)。
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(fake.stop).toHaveBeenCalledTimes(1)
    expect(scene.isVideoRecording).toBe(true)
    // 停止処理中の差し替え: 旧停止は破棄へ格上げされ、新リプレイの
    // start は録画中のため失敗するが、自動開始は保留される
    // (この時点ではまだ新エンコードは始まっていない)。
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    expect(fake.abort).toHaveBeenCalledTimes(1)
    expect(fake.start).toHaveBeenCalledTimes(2)
    expect(scene.stepCount).toBe(2)
    expect(scene.currentStep).toBe(0)
    expect(scene.hasEncodedVideo).toBe(false)
    // 旧 onstop が到着すると、破棄のため旧 Blob の受け渡しは起きず、
    // 終了通知で保留中の自動開始が再試行され、新リプレイの
    // エンコードが自動で始まる。
    fake.completeStop()
    expect(fake.saves).not.toHaveBeenCalled()
    expect(fake.start).toHaveBeenCalledTimes(3)
    expect(scene.hasEncodedVideo).toBe(false)
    expect(scene.videoState).toBe('encoding')
    expect(scene.isVideoRecording).toBe(true)
    expect(scene.videoRecordButton.text.text).toBe('作成中')
    // 新エンコードは通常どおり自動完了して ready になる。
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(fake.stop).toHaveBeenCalledTimes(2)
    fake.completeStop()
    expect(fake.saves).toHaveBeenCalledTimes(1)
    expect(scene.videoState).toBe('ready')
    expect(scene.videoRecordButton.text.text).toBe('保存')
  })

  it('N352-QA-02: 非同期の破棄停止中の setReplay では新 start がいったん失敗して保留され、旧 onstop 後も旧受け渡しはなく、新リプレイのエンコードが自動で始まる (レビュー M1)', () => {
    const fake = makeFakeRecorder({ asyncStop: true })
    const scene = makeScene({ fake })
    threeStep(scene)
    // 動画行タップで破棄停止を開始する (onstop 未着のまま録画中)。
    tapVideo(scene)
    expect(fake.abort).toHaveBeenCalledTimes(1)
    expect(scene.isVideoRecording).toBe(true)
    // 破棄停止中の差し替え: start は録画中のため失敗し、自動開始は
    // 保留される。
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    expect(fake.start).toHaveBeenCalledTimes(2)
    expect(scene.stepCount).toBe(2)
    expect(scene.hasEncodedVideo).toBe(false)
    // 旧 onstop 到着: 破棄のため受け渡しはなく、保留中の自動開始が
    // 再試行されて新リプレイのエンコードが始まる。
    fake.completeStop()
    expect(fake.saves).not.toHaveBeenCalled()
    expect(fake.start).toHaveBeenCalledTimes(3)
    expect(scene.hasEncodedVideo).toBe(false)
    expect(scene.videoState).toBe('encoding')
    expect(scene.isVideoRecording).toBe(true)
    expect(scene.videoRecordButton.text.text).toBe('作成中')
  })

  it('N352-QA-22: 保留中に手動操作 (動画行タップ = 取消) をすると自動開始の保留も落ち、旧 onstop 後も新エンコードは始まらない (レビュー M1 の判断記録)', () => {
    const fake = makeFakeRecorder({ asyncStop: true })
    const scene = makeScene({ fake })
    threeStep(scene)
    // 破棄停止中の差し替えで自動開始を保留状態にする。
    tapVideo(scene)
    expect(fake.abort).toHaveBeenCalledTimes(1)
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    expect(fake.start).toHaveBeenCalledTimes(2)
    // 保留中は旧レコーダがまだ録画中でラベルも「作成中」のため、
    // 動画行タップは既存の取消として効き、保留も落ちる。
    tapVideo(scene)
    expect(fake.abort).toHaveBeenCalledTimes(3)
    // 旧 onstop が到着しても自動開始は再試行されない。
    fake.completeStop()
    expect(fake.start).toHaveBeenCalledTimes(2)
    expect(fake.saves).not.toHaveBeenCalled()
    expect(scene.hasEncodedVideo).toBe(false)
    expect(scene.videoState).toBe('idle')
    expect(scene.videoRecordButton.text.text).toBe('動画')
  })

  it('N352-QA-03: tail 積算 799ms 時点の手動操作 (stepForward) では取消が勝ち、その後どれだけ update しても完了 stop は呼ばれず待機のまま', () => {
    const fake = makeFakeRecorder()
    const scene = makeScene({ fake })
    threeStep(scene)
    // 最終ステップへ進め、tail を 799ms まで積算する。
    scene.update(400)
    scene.update(400)
    scene.update(400)
    scene.update(400)
    expect(scene.currentStep).toBe(2)
    scene.update(399)
    expect(fake.stop).not.toHaveBeenCalled()
    expect(scene.isVideoRecording).toBe(true)
    // 完了直前の手動操作はエンコード取消 (破棄) になる。
    scene.stepForward()
    expect(fake.abort).toHaveBeenCalledTimes(1)
    expect(scene.videoState).toBe('idle')
    expect(scene.videoRecordButton.text.text).toBe('動画')
    // 取消後はどれだけ時間が流れても完了 stop は呼ばれない。
    scene.update(100_000)
    scene.update(100_000)
    expect(fake.stop).not.toHaveBeenCalled()
    expect(fake.saves).not.toHaveBeenCalled()
    expect(scene.videoState).toBe('idle')
  })

  it('N352-QA-04: 完了 stop 要求済み (onstop 未着) の間の動画行タップは破棄へ格上げし、onstop 到着後も ready にならず保持なし (表 A2)', () => {
    const fake = makeFakeRecorder({ asyncStop: true })
    const scene = makeScene({ fake })
    threeStep(scene)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(fake.stop).toHaveBeenCalledTimes(1)
    expect(scene.isVideoRecording).toBe(true)
    // 完了停止の処理中のタップは取消として効き、停止を破棄へ
    // 格上げする (実レコーダへの追加の stop 委譲はない)。
    tapVideo(scene)
    expect(fake.abort).toHaveBeenCalledTimes(1)
    expect(fake.stop).toHaveBeenCalledTimes(1)
    // onstop が到着しても ready にはならず、保持も生まれない。
    fake.completeStop()
    expect(fake.saves).not.toHaveBeenCalled()
    expect(scene.hasEncodedVideo).toBe(false)
    expect(scene.videoState).toBe('idle')
    expect(scene.videoRecordButton.text.text).toBe('動画')
  })

  it('N352-QA-08: ready 保持中の言語切替で canShareFile の再判定がラベルへ反映される (シェア→SAVE / 保存→SHARE の両方向)', () => {
    const fake = makeFakeRecorder()
    let canShareResult = true
    const videoShare: ReplayVideoShareLike = {
      canShareFile: () => canShareResult,
      shareFile: vi.fn(async () => {}),
    }
    const scene = makeScene({ fake, videoShare })
    threeStep(scene)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.videoState).toBe('ready')
    expect(scene.videoRecordButton.text.text).toBe('シェア')
    // 共有可否が true → false へ変わった環境での言語切替では、
    // ラベルは保存側へ再判定される。
    canShareResult = false
    setLanguage('en')
    expect(scene.videoRecordButton.text.text).toBe('SAVE')
    // 逆方向 (false → true) でも再判定され、シェアへ戻る。
    canShareResult = true
    setLanguage('ja')
    expect(scene.videoRecordButton.text.text).toBe('シェア')
    expect(scene.videoState).toBe('ready')
    expect(scene.hasEncodedVideo).toBe(true)
  })

  it('N352-QA-09: ready で canShareFile が throw する注入ではラベルは「保存」で、タップはダウンロードに倒れ、例外は漏れない (表 B5 / A5)', () => {
    const fake = makeFakeRecorder()
    const shareFile = vi.fn(async () => {})
    const videoShare: ReplayVideoShareLike = {
      canShareFile: () => {
        throw new Error('canShare exploded')
      },
      shareFile,
    }
    const onDownloadVideo = vi.fn()
    const scene = makeScene({ fake, videoShare, onDownloadVideo })
    threeStep(scene)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    // 判定の throw は「共有不可」として読み替えられ、ラベルは保存。
    expect(scene.videoState).toBe('ready')
    expect(scene.videoRecordButton.text.text).toBe('保存')
    // タップは例外なくダウンロードへ倒れ、保持は続く。
    expect(() => tapVideo(scene)).not.toThrow()
    expect(shareFile).not.toHaveBeenCalled()
    expect(onDownloadVideo).toHaveBeenCalledTimes(1)
    expect(onDownloadVideo.mock.calls[0][1]).toBe(FAKE_VIDEO_FILENAME)
    expect(scene.videoState).toBe('ready')
  })

  it('N352-QA-10: 共有シート表示中の setReplay 差し替えでは保持が破棄され、旧 promise 決着後も旧 Blob は復活せず、決着まで新 ready のタップは無視され決着後はタップできる', async () => {
    const fake = makeFakeRecorder()
    const gates: { resolve: (() => void) | null }[] = []
    const shareFile = vi.fn(
      (_blob: Blob, _filename: string): Promise<void> =>
        new Promise<void>(resolve => {
          gates.push({ resolve })
        })
    )
    const videoShare: ReplayVideoShareLike = {
      canShareFile: () => true,
      shareFile,
    }
    const scene = makeScene({ fake, videoShare })
    const acceptSpy = vi.spyOn(scene, 'acceptEncodedVideo')
    threeStep(scene)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.videoState).toBe('ready')
    const firstBlob = acceptSpy.mock.calls[0][0] as Blob
    // 共有シートを開く (promise は未決着 = 表示中)。
    tapVideo(scene)
    expect(shareFile).toHaveBeenCalledTimes(1)
    expect(shareFile.mock.calls[0][0]).toBe(firstBlob)
    // 表示中の差し替え: 保持は破棄され、新リプレイの自動開始になる。
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    expect(scene.hasEncodedVideo).toBe(false)
    expect(scene.videoState).toBe('encoding')
    // 新リプレイを ready まで進める。
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.videoState).toBe('ready')
    expect(acceptSpy.mock.calls).toHaveLength(2)
    const secondBlob = acceptSpy.mock.calls[1][0] as Blob
    expect(secondBlob).not.toBe(firstBlob)
    // 旧 promise が未決着の間は in-flight が残り、新 ready の
    // タップは無視される。
    tapVideo(scene)
    expect(shareFile).toHaveBeenCalledTimes(1)
    // 旧 promise の決着で旧 Blob が復活することはなく、保持は
    // 新リプレイの動画のまま、in-flight は解除される。
    gates[0].resolve?.()
    await Promise.resolve()
    await Promise.resolve()
    expect(scene.videoState).toBe('ready')
    expect(scene.hasEncodedVideo).toBe(true)
    tapVideo(scene)
    expect(shareFile).toHaveBeenCalledTimes(2)
    expect(shareFile.mock.calls[1][0]).toBe(secondBlob)
    gates[1].resolve?.()
    await Promise.resolve()
  })

  it('N352-QA-11: 共有表示中の「もどる」離脱では onExit が通常通り発火し、旧 promise の reject 決着で例外は出ない', async () => {
    const fake = makeFakeRecorder()
    const gates: { reject: ((error: unknown) => void) | null }[] = []
    const shareFile = vi.fn(
      (_blob: Blob, _filename: string): Promise<void> =>
        new Promise<void>((_resolve, reject) => {
          gates.push({ reject })
        })
    )
    const videoShare: ReplayVideoShareLike = {
      canShareFile: () => true,
      shareFile,
    }
    const onExit = vi.fn()
    const scene = makeScene({ fake, videoShare, onExit })
    threeStep(scene)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.videoState).toBe('ready')
    tapVideo(scene)
    expect(shareFile).toHaveBeenCalledTimes(1)
    // 共有表示中の離脱: 保持は破棄され、onExit は通常通り発火する。
    tapTitle(scene)
    expect(onExit).toHaveBeenCalledTimes(1)
    expect(scene.hasEncodedVideo).toBe(false)
    expect(scene.videoState).toBe('idle')
    // 旧 promise が後から reject で決着しても、例外・未処理
    // rejection は出ず、状態は待機のまま。
    const abortError = new Error('cancelled')
    abortError.name = 'AbortError'
    gates[0].reject?.(abortError)
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(scene.videoState).toBe('idle')
    expect(scene.hasEncodedVideo).toBe(false)
  })

  it('N352-QA-12: 共有の reject が AbortError 以外 (NotAllowedError) でも ready のまま保持が続き、in-flight が解除されて再タップで再共有できる', async () => {
    const fake = makeFakeRecorder()
    let shareCalls = 0
    const shareFile = vi.fn(async (): Promise<void> => {
      shareCalls++
      if (shareCalls === 1) {
        const denied = new Error('denied')
        denied.name = 'NotAllowedError'
        throw denied
      }
    })
    const videoShare: ReplayVideoShareLike = {
      canShareFile: () => true,
      shareFile,
    }
    const scene = makeScene({ fake, videoShare })
    threeStep(scene)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.videoState).toBe('ready')
    tapVideo(scene)
    expect(shareFile).toHaveBeenCalledTimes(1)
    await Promise.resolve()
    await Promise.resolve()
    // 失敗でも状態は変わらず ready のまま。
    expect(scene.videoState).toBe('ready')
    expect(scene.videoRecordButton.text.text).toBe('シェア')
    expect(scene.hasEncodedVideo).toBe(true)
    // in-flight は解除されているため、再タップで再共有できる。
    tapVideo(scene)
    expect(shareFile).toHaveBeenCalledTimes(2)
    await Promise.resolve()
    await Promise.resolve()
    expect(scene.videoState).toBe('ready')
  })

  it('N352-QA-13: shareFile が同期 throw する注入では in-flight が解除され ready のままで、ダウンロードへは倒れない', () => {
    const fake = makeFakeRecorder()
    const shareFile = vi.fn((): Promise<void> => {
      throw new Error('share exploded synchronously')
    })
    const videoShare: ReplayVideoShareLike = {
      canShareFile: () => true,
      shareFile,
    }
    const onDownloadVideo = vi.fn()
    const scene = makeScene({ fake, videoShare, onDownloadVideo })
    threeStep(scene)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.videoState).toBe('ready')
    // 同期 throw はタップ側へ漏れず、フォールバックのダウンロード
    // にも倒れない (共有経路の失敗として ready のまま終わる)。
    expect(() => tapVideo(scene)).not.toThrow()
    expect(shareFile).toHaveBeenCalledTimes(1)
    expect(onDownloadVideo).not.toHaveBeenCalled()
    expect(scene.videoState).toBe('ready')
    expect(scene.hasEncodedVideo).toBe(true)
    // in-flight は解除されているため再タップで再試行できる。
    expect(() => tapVideo(scene)).not.toThrow()
    expect(shareFile).toHaveBeenCalledTimes(2)
    expect(onDownloadVideo).not.toHaveBeenCalled()
  })

  it('N352-QA-15: ready タップで onDownloadVideo 未注入 (videoShare 注入あり canShare false / 両方未注入) でも例外なく終わる (表 A6)', () => {
    // videoShare は注入されているが共有不可で、ダウンロード先が
    // 未注入: タップは何も起きず例外もない。
    const fakeA = makeFakeRecorder()
    const shareFileA = vi.fn(async () => {})
    const sceneA = makeScene({
      fake: fakeA,
      videoShare: { canShareFile: () => false, shareFile: shareFileA },
    })
    threeStep(sceneA)
    sceneA.update(REPLAY_STEP_INTERVAL_MS)
    sceneA.update(REPLAY_STEP_INTERVAL_MS)
    sceneA.update(REPLAY_STEP_INTERVAL_MS)
    expect(sceneA.videoState).toBe('ready')
    expect(sceneA.videoRecordButton.text.text).toBe('保存')
    expect(() => tapVideo(sceneA)).not.toThrow()
    expect(shareFileA).not.toHaveBeenCalled()
    expect(sceneA.videoState).toBe('ready')
    expect(sceneA.hasEncodedVideo).toBe(true)

    // 共有・ダウンロードの両方が未注入でも同じ。
    const fakeB = makeFakeRecorder()
    const sceneB = makeScene({ fake: fakeB })
    threeStep(sceneB)
    sceneB.update(REPLAY_STEP_INTERVAL_MS)
    sceneB.update(REPLAY_STEP_INTERVAL_MS)
    sceneB.update(REPLAY_STEP_INTERVAL_MS)
    expect(sceneB.videoState).toBe('ready')
    expect(() => tapVideo(sceneB)).not.toThrow()
    expect(sceneB.videoState).toBe('ready')
    expect(sceneB.hasEncodedVideo).toBe(true)
  })

  it('N352-QA-16: シーンレベルで録画中エラーが起きると待機「動画」に戻って保持はなく、エラー後に旧世代の完了が遅れて届いても保持せず ready 化せず、その後タップで再エンコード開始できる (レビュー S1)', () => {
    const fake = makeFakeRecorder()
    const scene = makeScene({ fake })
    threeStep(scene)
    expect(scene.videoState).toBe('encoding')
    const erroredSession = fake.recorder.sessionId()
    // 録画中エラー: 受け渡しは起きず、待機へ戻る。
    fake.failWithError()
    expect(fake.saves).not.toHaveBeenCalled()
    expect(scene.isVideoRecording).toBe(false)
    expect(scene.videoState).toBe('idle')
    expect(scene.hasEncodedVideo).toBe(false)
    expect(scene.videoRecordButton.text.text).toBe('動画')
    // レビュー S1: エラー通知で受け入れ世代が無効化されているため、
    // エラー後にそのセッションの完了が遅れて届いても保持せず、
    // ready 化もラベルへの影響もしない。
    fake.deliverSession(erroredSession)
    expect(scene.hasEncodedVideo).toBe(false)
    expect(scene.videoState).toBe('idle')
    expect(scene.videoRecordButton.text.text).toBe('動画')
    // エラーは恒常無効化にならない: タップで再エンコードできる。
    tapVideo(scene)
    expect(fake.start).toHaveBeenCalledTimes(2)
    expect(scene.videoState).toBe('encoding')
    expect(scene.videoRecordButton.text.text).toBe('作成中')
  })

  it('N352-QA-17: ready 状態での手動操作 (stepForward / stepBack / togglePlayPause) では abort は呼ばれず、保持 Blob と ready ラベルが不変', () => {
    const fake = makeFakeRecorder()
    const onDownloadVideo = vi.fn()
    const scene = makeScene({ fake, onDownloadVideo })
    const acceptSpy = vi.spyOn(scene, 'acceptEncodedVideo')
    threeStep(scene)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.videoState).toBe('ready')
    const heldBlob = acceptSpy.mock.calls[0][0] as Blob
    // ready の保持は手動操作の取消対象ではない。
    scene.stepForward()
    expect(fake.abort).not.toHaveBeenCalled()
    expect(scene.hasEncodedVideo).toBe(true)
    expect(scene.videoState).toBe('ready')
    expect(scene.videoRecordButton.text.text).toBe('保存')
    scene.stepBack()
    expect(fake.abort).not.toHaveBeenCalled()
    expect(scene.videoState).toBe('ready')
    scene.togglePlayPause()
    expect(fake.abort).not.toHaveBeenCalled()
    expect(scene.videoState).toBe('ready')
    expect(scene.videoRecordButton.text.text).toBe('保存')
    // 保持 Blob は同一参照のまま、タップでそのまま保存できる。
    tapVideo(scene)
    expect(onDownloadVideo).toHaveBeenCalledTimes(1)
    expect(onDownloadVideo.mock.calls[0][0]).toBe(heldBlob)
  })

  it('N352-QA-20: 多数ステップ (スナップショット 19 件 = 全 20 ステップ) の自動完了は start 1 回だけで、最終ステップ到達前は stop されず、到達後 tail 800 で stop ちょうど 1 回・ready になる', () => {
    const fake = makeFakeRecorder()
    const scene = makeScene({ fake })
    const snapshots = Array.from({ length: 19 }, (_, i) => [
      stateWith((i + 1) * 10),
    ])
    scene.setReplay([stateWith(0)], snapshots)
    expect(scene.stepCount).toBe(20)
    expect(fake.start).toHaveBeenCalledTimes(1)
    // 400ms 刻みで進める: 37 回目までは最終ステップ未到達で、
    // どれだけ積算しても stop は呼ばれない。
    for (let i = 0; i < 37; i++) scene.update(400)
    expect(scene.currentStep).toBe(18)
    expect(fake.stop).not.toHaveBeenCalled()
    // 38 回目で最終ステップへ到達する (到達時点の tail は 400)。
    scene.update(400)
    expect(scene.currentStep).toBe(19)
    expect(fake.stop).not.toHaveBeenCalled()
    scene.update(399)
    expect(fake.stop).not.toHaveBeenCalled()
    // tail が 800 に達した時点で stop はちょうど 1 回、ready になる。
    scene.update(1)
    expect(fake.stop).toHaveBeenCalledTimes(1)
    expect(fake.saves).toHaveBeenCalledTimes(1)
    expect(scene.videoState).toBe('ready')
    expect(fake.start).toHaveBeenCalledTimes(1)
    scene.update(10_000)
    expect(fake.stop).toHaveBeenCalledTimes(1)
  })

  it('N352-QA-21: スナップショット 1 件 (全 2 ステップ) でも自動開始から最終ステップ到達 + tail 800 で自動完了し ready になる', () => {
    const fake = makeFakeRecorder()
    const scene = makeScene({ fake })
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    expect(scene.stepCount).toBe(2)
    expect(fake.start).toHaveBeenCalledTimes(1)
    expect(scene.videoState).toBe('encoding')
    scene.update(400)
    expect(scene.currentStep).toBe(0)
    // 最終ステップへ到達 (到達時点の tail は 400)。
    scene.update(400)
    expect(scene.currentStep).toBe(1)
    expect(fake.stop).not.toHaveBeenCalled()
    scene.update(399)
    expect(fake.stop).not.toHaveBeenCalled()
    scene.update(1)
    expect(fake.stop).toHaveBeenCalledTimes(1)
    expect(fake.saves).toHaveBeenCalledTimes(1)
    expect(scene.videoState).toBe('ready')
    expect(scene.videoRecordButton.text.text).toBe('保存')
  })

  it('N352-QA-22: tail 801ms を一括 update で跨いでも完了 stop は 1 回だけ呼ばれる', () => {
    const fake = makeFakeRecorder()
    const scene = makeScene({ fake })
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    scene.update(400)
    scene.update(400)
    expect(scene.currentStep).toBe(1)
    expect(fake.stop).not.toHaveBeenCalled()
    // tail 400 + 801 で一気に境界を跨いでも stop は 1 回だけ。
    scene.update(801)
    expect(fake.stop).toHaveBeenCalledTimes(1)
    expect(fake.saves).toHaveBeenCalledTimes(1)
    expect(scene.videoState).toBe('ready')
    scene.update(10_000)
    expect(fake.stop).toHaveBeenCalledTimes(1)
    expect(fake.saves).toHaveBeenCalledTimes(1)
  })

  it('N352-QA-23: 待機タップの手動開始が失敗した場合、最終ステップ表示中・ポーズ中のままステップもポーズも変わらない (表 A8)', () => {
    const fake = makeFakeRecorder()
    fake.setStartResult(false)
    const scene = makeScene({ fake })
    threeStep(scene)
    // 自動開始も失敗して待機のまま。
    expect(fake.start).toHaveBeenCalledTimes(1)
    expect(scene.videoState).toBe('idle')
    // 最終ステップまで手動で進めてポーズ状態にする。
    scene.stepForward()
    scene.stepForward()
    expect(scene.currentStep).toBe(2)
    expect(scene.isPaused).toBe(true)
    // 開始に失敗するタップでは、ステップもポーズも一切動かない
    // (成功してから状態を動かす順序のピン)。
    tapVideo(scene)
    expect(fake.start).toHaveBeenCalledTimes(2)
    expect(scene.currentStep).toBe(2)
    expect(scene.isPaused).toBe(true)
    expect(scene.videoState).toBe('idle')
    expect(scene.videoRecordButton.text.text).toBe('動画')
  })

  it('N352-QA-24: setReplay 前 (steps 空) の動画行タップでは start は呼ばれず no-op になる (表 A9)', () => {
    const fake = makeFakeRecorder()
    const scene = makeScene({ fake })
    // レコーダ対応環境で動画行は出ているが、リプレイ未セット。
    expect(scene.hasVideoRecording).toBe(true)
    expect(scene.stepCount).toBe(0)
    expect(() => tapVideo(scene)).not.toThrow()
    expect(fake.start).not.toHaveBeenCalled()
    expect(scene.videoState).toBe('idle')
    expect(scene.videoRecordButton.text.text).toBe('動画')
  })

  it('N352-QA-25: エンコード取消はキーボード経路 (attachInputs) と画面行の pointertap 経由でも各 1 回だけ abort される', () => {
    // キーボード → (stepForward) 経由。
    const fakeKb = makeFakeRecorder()
    const sceneKb = makeScene({ fake: fakeKb })
    threeStep(sceneKb)
    expect(sceneKb.videoState).toBe('encoding')
    const kb = fakeKeyboard()
    const unsub = sceneKb.attachInputs(kb.keyboard)
    kb.dispatch('right')
    unsub()
    expect(fakeKb.abort).toHaveBeenCalledTimes(1)
    expect(sceneKb.videoState).toBe('idle')
    expect(fakeKb.saves).not.toHaveBeenCalled()

    // 画面の「次へ」行の pointertap 経由。
    const fakeTap = makeFakeRecorder()
    const sceneTap = makeScene({ fake: fakeTap })
    threeStep(sceneTap)
    expect(sceneTap.videoState).toBe('encoding')
    internals345Of(sceneTap).nextButton.text.emit(
      'pointertap',
      stubPointerEvent
    )
    expect(fakeTap.abort).toHaveBeenCalledTimes(1)
    expect(sceneTap.videoState).toBe('idle')
    expect(fakeTap.saves).not.toHaveBeenCalled()
  })

  it('N352-QA-26: 対戦リプレイの動画行の判定幅は下限 140 のまま (実測最大 105.2 が下限未満の側のピン)', () => {
    const fake = makeFakeRecorder()
    const scene = makeScene({ fake })
    scene.setReplay(
      [stateWith(0), stateWith(0)],
      [[stateWith(10), stateWith(20)]]
    )
    const video = scene.videoRecordButton
    // 対戦例外でフォントは 20px になり、その実測最大 (en ENCODING
    // 105.2px) は下限 140 未満のため、判定幅は下限のままになる
    // (シングルの 263.0 とは異なる側のピン)。
    expect(video.text.style.fontSize).toBe(20)
    expect(video.text.hitArea).toEqual(new Rectangle(-140, -30, 140, 60))
  })
})
// SoundManager は playSfx を記録するフェイクを注入し、「どのキーが・
// 何回・どの順序で」だけを固定する (実音の統合は SM 系が担う)。
// 発音点は advanceStep 経由の前進のみ: 後退・初期表示・再表示・
// 進めなかった前進では鳴らない。
// ----------------------------------------------------------------------

describe('ReplayScene の再生 SE マッピング (Issue #345)', () => {
  const scenes: ReplayScene[] = []

  beforeEach(() => {
    localStorage.clear()
    setLanguage('ja')
  })

  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
    setLanguage('ja')
    localStorage.clear()
  })

  function makeSeScene(
    opts: {
      outcomes?: readonly ComputedMoveOutcome[]
      withSound?: boolean
      withRecorder?: boolean
      players?: 1 | 2
      snapshots?: number
    } = {}
  ): { scene: ReplayScene; playSfx: ReturnType<typeof vi.fn> } {
    const playSfx = vi.fn()
    const fake = opts.withRecorder ? makeFakeRecorder() : undefined
    const scene = new ReplayScene({
      onExit: vi.fn(),
      soundManager:
        opts.withSound === false
          ? undefined
          : ({ playSfx } as unknown as SoundManager),
      videoRecorder: fake?.recorder,
    })
    fake?.wireTo(scene)
    scenes.push(scene)
    const snapCount = opts.snapshots ?? 2
    const snaps: GameState[][] = []
    for (let i = 0; i < snapCount; i++) {
      snaps.push(
        opts.players === 2
          ? [stateWith((i + 1) * 10), stateWith((i + 1) * 20)]
          : [stateWith((i + 1) * 70)]
      )
    }
    scene.setReplay(
      opts.players === 2 ? [stateWith(0), stateWith(0)] : [stateWith(0)],
      snaps,
      undefined,
      opts.outcomes
    )
    return { scene, playSfx }
  }

  const keysOf = (playSfx: ReturnType<typeof vi.fn>): string[] =>
    playSfx.mock.calls.map(c => c[0] as string)

  it('N345-SE-01: 消去あり (chains < 2) の前進では block-clear だけが 1 回鳴る', () => {
    const { scene, playSfx } = makeSeScene({
      outcomes: [outcome(3, 1), outcome(0, 0)],
    })
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(1)
    expect(keysOf(playSfx)).toEqual(['block-clear'])
  })

  it('N345-SE-02: 連鎖 (chains >= 2) では block-clear → chain-up の順で追加される', () => {
    const { scene, playSfx } = makeSeScene({
      outcomes: [outcome(5, 2), outcome(0, 0)],
    })
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(keysOf(playSfx)).toEqual(['block-clear', 'chain-up'])
    expect(playSfx.mock.invocationCallOrder[0]).toBeLessThan(
      playSfx.mock.invocationCallOrder[1]
    )
  })

  it('N345-SE-03: chains の境界は 1 で chain-up なし、2 で chain-up あり', () => {
    const { scene, playSfx } = makeSeScene({
      outcomes: [outcome(3, 1), outcome(3, 2)],
    })
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(keysOf(playSfx)).toEqual(['block-clear'])
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(keysOf(playSfx)).toEqual(['block-clear', 'block-clear', 'chain-up'])
  })

  it('N345-SE-04: 消去なし (cleared = 0) の前進では block-land だけが 1 回鳴る', () => {
    const { scene, playSfx } = makeSeScene({
      outcomes: [outcome(0, 0), outcome(0, 0)],
    })
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(keysOf(playSfx)).toEqual(['block-land'])
  })

  it('N345-SE-05: 手動前進 (メソッド / 次へ行タップ / キーボード right) でも同じマッピングで鳴る', () => {
    const byMethod = makeSeScene({ outcomes: [outcome(3, 1)] })
    byMethod.scene.stepForward()
    expect(keysOf(byMethod.playSfx)).toEqual(['block-clear'])

    const byTap = makeSeScene({ outcomes: [outcome(0, 0)] })
    findControl(byTap.scene, '次へ').emit('pointertap', stubPointerEvent)
    expect(keysOf(byTap.playSfx)).toEqual(['block-land'])

    const byKey = makeSeScene({ outcomes: [outcome(3, 2)] })
    const kb = fakeKeyboard()
    const unsub = byKey.scene.attachInputs(kb.keyboard)
    kb.dispatch('right')
    unsub()
    expect(keysOf(byKey.playSfx)).toEqual(['block-clear', 'chain-up'])
  })

  it('N345-SE-06: 後退 (メソッド / 前へ行タップ / キーボード left) では一切鳴らない', () => {
    const { scene, playSfx } = makeSeScene({
      outcomes: [outcome(3, 1), outcome(3, 1)],
    })
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(2)
    playSfx.mockClear()
    scene.stepBack()
    findControl(scene, '前へ').emit('pointertap', stubPointerEvent)
    // 先頭に戻ったので、もう一度進めてからキーボードでも戻す。
    scene.stepForward()
    playSfx.mockClear()
    const kb = fakeKeyboard()
    const unsub = scene.attachInputs(kb.keyboard)
    kb.dispatch('left')
    unsub()
    expect(playSfx).not.toHaveBeenCalled()
  })

  it('N345-SE-07: setReplay 直後の初期表示 (step 0) では鳴らない', () => {
    const { playSfx } = makeSeScene({
      outcomes: [outcome(3, 2), outcome(3, 2)],
    })
    expect(playSfx).not.toHaveBeenCalled()
  })

  it('N345-SE-08: outcomes 未渡しでは自動送り + 手動ステップを通しても全編無音で例外なし (既存経路の回帰)', () => {
    const { scene, playSfx } = makeSeScene({})
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.stepForward()
    scene.stepBack()
    // 手動ステップの自動ポーズを解除してから自動送りで末尾まで進める。
    scene.togglePlayPause()
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(2)
    expect(playSfx).not.toHaveBeenCalled()
  })

  it('N345-SE-09: SoundManager 未注入では outcomes があっても無音・例外なしで再生は進む', () => {
    const { scene } = makeSeScene({
      outcomes: [outcome(3, 2), outcome(3, 2)],
      withSound: false,
    })
    expect(() => {
      scene.update(REPLAY_STEP_INTERVAL_MS)
      scene.update(REPLAY_STEP_INTERVAL_MS)
    }).not.toThrow()
    expect(scene.currentStep).toBe(2)
  })

  it('N345-SE-10: outcomes がステップ数より短い場合、欠けた手では無音で例外なく、ある手では通常どおり鳴る', () => {
    const { scene, playSfx } = makeSeScene({
      outcomes: [outcome(3, 1)],
      snapshots: 2,
    })
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(keysOf(playSfx)).toEqual(['block-clear'])
    expect(() => scene.update(REPLAY_STEP_INTERVAL_MS)).not.toThrow()
    expect(scene.currentStep).toBe(2)
    expect(keysOf(playSfx)).toEqual(['block-clear'])
  })

  it('N345-SE-11: 進めなかった前進 (末尾クランプ) では鳴らない', () => {
    const { scene, playSfx } = makeSeScene({
      outcomes: [outcome(3, 1), outcome(3, 1)],
    })
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(2)
    playSfx.mockClear()
    scene.stepForward()
    scene.update(REPLAY_STEP_INTERVAL_MS)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(2)
    expect(playSfx).not.toHaveBeenCalled()
  })

  it('N345-SE-12: 後退 → 再前進では同じ手が再び鳴る (既読管理をしない)', () => {
    const { scene, playSfx } = makeSeScene({
      outcomes: [outcome(3, 1), outcome(0, 0)],
    })
    scene.stepForward()
    expect(keysOf(playSfx)).toEqual(['block-clear'])
    scene.stepBack()
    scene.stepForward()
    expect(keysOf(playSfx)).toEqual(['block-clear', 'block-clear'])
  })

  it('N345-SE-13: 言語切替による再表示 (showStep) では追加で鳴らない', () => {
    const { scene, playSfx } = makeSeScene({
      outcomes: [outcome(3, 2), outcome(0, 0)],
    })
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(keysOf(playSfx)).toEqual(['block-clear', 'chain-up'])
    setLanguage('en')
    setLanguage('ja')
    expect(keysOf(playSfx)).toEqual(['block-clear', 'chain-up'])
  })

  it('N345-SE-14: 対戦でも 1 ステップにつきマッピングは 1 セットだけ (プレイヤー数で二重にならない)', () => {
    const { scene, playSfx } = makeSeScene({
      outcomes: [outcome(3, 2)],
      players: 2,
      snapshots: 1,
    })
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(1)
    expect(keysOf(playSfx)).toEqual(['block-clear', 'chain-up'])
  })

  it('N345-SE-15: block-splash はどの outcome の組合せでも鳴らない', () => {
    const { scene, playSfx } = makeSeScene({
      outcomes: [outcome(0, 0), outcome(3, 1), outcome(3, 2), outcome(3, 5)],
      snapshots: 4,
    })
    for (let i = 0; i < 4; i++) scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(4)
    const keys = keysOf(playSfx)
    expect(keys).toEqual([
      'block-land',
      'block-clear',
      'block-clear',
      'chain-up',
      'block-clear',
      'chain-up',
    ])
    expect(keys).not.toContain('block-splash')
    expect(new Set(keys)).toEqual(
      new Set(['block-land', 'block-clear', 'chain-up'])
    )
  })

  it('N345-SE-16: エンコード開始 (自動開始・手動再開) の step 0 巻き戻しでは鳴らず、その後の自動再生の前進で通常どおり鳴る (Issue #352)', () => {
    const { scene, playSfx } = makeSeScene({
      outcomes: [outcome(3, 1), outcome(0, 0)],
      withRecorder: true,
    })
    // setReplay の自動開始は step 0 の初期表示で、無音。
    expect(scene.isVideoRecording).toBe(true)
    expect(playSfx).not.toHaveBeenCalled()
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(keysOf(playSfx)).toEqual(['block-clear'])
    playSfx.mockClear()
    // 動画行タップで取消 → 再タップで手動再開 (step 0 へ巻き戻し):
    // 巻き戻し自体は無音。
    scene.videoRecordButton.text.emit('pointertap', stubPointerEvent)
    expect(scene.isVideoRecording).toBe(false)
    scene.videoRecordButton.text.emit('pointertap', stubPointerEvent)
    expect(scene.currentStep).toBe(0)
    expect(scene.isVideoRecording).toBe(true)
    expect(playSfx).not.toHaveBeenCalled()
    // その後の自動再生では通常どおり発音する (録画に SE が入る前提)。
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(1)
    expect(keysOf(playSfx)).toEqual(['block-clear'])
  })
})
