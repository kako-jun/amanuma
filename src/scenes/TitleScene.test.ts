/**
 * TitleScene のユニットテスト (Issue #21)。
 *
 * jsdom + KeyboardEvent ベースで「キーボード経由のシーン選択」を検証する。
 * Graphics の描画自体は jsdom では動かないが、コンストラクタ後の構造と
 * `attachInputs` 経由のコールバック発火だけは確認できる。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  Graphics,
  Rectangle,
  Text,
  Texture,
  type FederatedPointerEvent,
} from 'pixi.js'
import {
  GAME_DIFFICULTY_LABELS,
  GAME_MODE_LABELS,
  TITLE_MENU_LABELS,
  TitleScene,
  type TitleAction,
} from './TitleScene'
import { OptionsScene } from './OptionsScene'
import {
  CLICKABLE_FILL,
  CLICKABLE_FONT_FAMILY,
  CLICKABLE_FONT_WEIGHT,
  CLICKABLE_GLOW_ALPHA,
  CLICKABLE_GLOW_BLUR_RATIO,
  CLICKABLE_GLOW_COLOR,
  CLICKABLE_HOVER_GLOW_ALPHA,
  CLICKABLE_HOVER_GLOW_BLUR_RATIO,
  CLICKABLE_LETTER_SPACING,
  OPERABLE_FONT_SIZE_PX,
  clickableHoverTextStyle,
  clickableTextStyle,
} from './clickableStyle'
import { KeyboardManager } from '../input/KeyboardManager'
import { setLanguage } from '../lib/language'
import {
  BACK_BUTTON_ROW_HEIGHT_PX,
  TITLE_BEST_GLYPH_HEIGHT_PX,
  TITLE_BEST_LABEL_GAP_PX,
  titleBestReadoutPosition,
  titleLayout,
  VIEW_H,
} from './layout'
import { formatScoreDigits } from '../game/scoreDisplay'
import { HIGH_SCORE_STORAGE_KEY } from '../persistence/highScore'

describe('TitleScene', () => {
  let keyboard: KeyboardManager
  let scene: TitleScene
  let selected: TitleAction[]
  let unsub: () => void

  beforeEach(() => {
    selected = []
    scene = new TitleScene(action => selected.push(action))
    keyboard = new KeyboardManager()
    keyboard.attach(window)
    unsub = scene.attachInputs(keyboard)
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

  it('コンストラクタで child が複数追加されている', () => {
    // ロゴ + 副題 + ボタン 3 つ (Graphics + Text 各 1) = 2 + 6 = 8 個。
    // 厳密な内訳は実装詳細なので「3 個以上」までで満足する。
    expect(scene.children.length).toBeGreaterThanOrEqual(3)
  })

  it('1 キーで "single" の選択段へ進む (Issue #108、即開始はしない)', () => {
    fire('1')
    expect(selected).toEqual([])
    expect(scene.getStage()).toBe('setup')
    expect(scene.getPendingKind()).toBe('single')
    // 選択段で Enter を押すと開始する (onStartGame 未注入時は onSelect へ)。
    fire('Enter')
    expect(selected).toEqual(['single'])
    expect(scene.getStage()).toBe('main')
  })

  it('2 キーで "battle" の選択段へ進む (Issue #108)', () => {
    fire('2')
    expect(selected).toEqual([])
    expect(scene.getStage()).toBe('setup')
    expect(scene.getPendingKind()).toBe('battle')
    fire('Enter')
    expect(selected).toEqual(['battle'])
  })

  it('Escape は何も選択しない (「終了」行は Issue #112 で廃止)', () => {
    fire('Escape')
    expect(selected).toEqual([])
    expect(scene.getStage()).toBe('main')
  })

  it('Enter (confirm) で "single" の選択段へ進む (Issue #108)', () => {
    fire('Enter')
    expect(selected).toEqual([])
    expect(scene.getStage()).toBe('setup')
    expect(scene.getPendingKind()).toBe('single')
  })

  it('選択段で Escape を押すとメイン段へ戻り、開始しない (Issue #108)', () => {
    fire('1')
    expect(scene.getStage()).toBe('setup')
    fire('Escape')
    expect(scene.getStage()).toBe('main')
    expect(selected).toEqual([])
  })

  it('4 キーで "options" が選択される (Issue #85、Issue #187 で 3 から付け替え)', () => {
    fire('4')
    expect(selected).toEqual(['options'])
  })

  it('3 キーで問題段へ進む (Issue #187、開始はしない)', () => {
    fire('3')
    expect(selected).toEqual([])
    expect(scene.getStage()).toBe('problem')
  })

  it('未対応キーは発火しない', () => {
    fire('a')
    fire('5')
    fire('p')
    expect(selected).toEqual([])
  })

  it('attachInputs の戻り値で unsubscribe できる', () => {
    unsub()
    fire('1')
    expect(selected).toEqual([])
  })

  it('複数キー連続 → 複数回コールバック', () => {
    // Issue #108: 1 / 2 は選択段へ進むため、開始は Enter で確定する。
    fire('1')
    fire('Enter')
    fire('2')
    fire('Enter')
    fire('Escape')
    expect(selected).toEqual(['single', 'battle'])
  })

  interface EntryShape {
    action: TitleAction
    label: string
    node: import('pixi.js').Container
    text: Text | null
    sprite: import('pixi.js').Sprite | null
    hitArea: Rectangle
    centerY: number
    hovered: boolean
  }
  function entryOf(label: string): EntryShape {
    const internals = scene as unknown as {
      entries: EntryShape[]
      setupEntries: EntryShape[]
      continueEntry: EntryShape | null
    }
    const all = [
      ...internals.entries,
      ...internals.setupEntries,
      ...(internals.continueEntry ? [internals.continueEntry] : []),
    ]
    const e = all.find(x => x.label === label)
    if (!e) throw new Error(`メニュー行「${label}」が見つからない`)
    return e
  }

  it('TC-T-01: 「設定」行の pointertap で onSelect("options") が 1 回呼ばれる (Issue #85)', () => {
    entryOf('設定').node.emit('pointertap', {} as FederatedPointerEvent)
    expect(selected).toEqual(['options'])
  })

  it('TC-T-04: unsubscribe 後は 3 キーが発火しない (Issue #85)', () => {
    unsub()
    fire('3')
    expect(selected).toEqual([])
  })

  it('TC-T-05: メイン段は画像行 4 項目が シングル／バトル／問題／設定 の順で右下に並ぶ (Issue #112 / #187)', () => {
    const internals = scene as unknown as { entries: EntryShape[] }
    expect(internals.entries.map(e => e.label)).toEqual([
      'シングル',
      'バトル',
      '問題',
      '設定',
    ])
    // 右下・右寄せ: 全行の node.x は右端 (392)、中心 y は [87, 147, 207, 267]。
    expect(internals.entries.map(e => e.centerY)).toEqual([87, 147, 207, 267])
    for (const e of internals.entries) expect(e.node.x).toBe(392)
    for (const e of internals.entries) expect(e.node.visible).toBe(true)
  })

  it('TC-T-06: 「設定」行 hitArea の境界は上端・左端を含み下端・右端を含まない (Issue #112)', () => {
    // 画像行の hitArea は右端アンカー: Rectangle(-320, -30, 320, 60)。
    const optionsArea = entryOf('設定').hitArea
    const battleArea = entryOf('バトル').hitArea
    // 左上端 (-320, -30) は含む。
    expect(optionsArea.contains(-320, -30)).toBe(true)
    // 右端 (0) は含まない (右端そのものは行の外)。
    expect(optionsArea.contains(0, 0)).toBe(false)
    // 下端 (30) は含まない: 行ピッチ 60 のため、下端は次の行の上端に帰属する規則と同型。
    expect(optionsArea.contains(-1, 30)).toBe(false)
    expect(optionsArea.contains(-1, 29)).toBe(true)
    // 「バトル」行も同じ形状。
    expect(battleArea.contains(-320, -30)).toBe(true)
    expect(battleArea.contains(0, 0)).toBe(false)
  })

  it('TC-T-06b: 最終行「設定」hitArea の下端は画面内に収まる (Issue #112)', () => {
    const options = entryOf('設定')
    expect(options.centerY + options.hitArea.height / 2).toBeLessThanOrEqual(
      VIEW_H / 2
    )
    expect(options.centerY + options.hitArea.height / 2).toBe(297)
  })

  it('TC-T-07: hover で「設定」行の画像だけ tint が変わり pointerout で戻る (Issue #112)', () => {
    const options = entryOf('設定')
    const single = entryOf('シングル')
    if (!options.sprite || !single.sprite) throw new Error('画像行でない')
    expect(options.sprite.tint).toBe(0xffffff)

    options.node.emit('pointerover', {} as FederatedPointerEvent)
    expect(options.sprite.tint).toBe(0x9fe6ff)
    expect(single.sprite.tint).toBe(0xffffff) // 他行は通常のまま

    options.node.emit('pointerout', {} as FederatedPointerEvent)
    expect(options.sprite.tint).toBe(0xffffff)
  })

  it('vi spy で発火順を確認できる', () => {
    unsub()
    const spy = vi.fn<(action: TitleAction) => void>()
    const s2 = new TitleScene(spy)
    const u2 = s2.attachInputs(keyboard)
    // Issue #108: 1 は選択段へ進むだけ。開始 (Enter) で初めて発火する。
    fire('1')
    expect(spy).not.toHaveBeenCalled()
    fire('Enter')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy).toHaveBeenCalledWith('single')
    u2()
    s2.destroy()
  })
})

/**
 * モード / 難易度選択段のテスト (Issue #108)。
 *
 * - 既定は タイムアタック / やさしい。モード行・難易度行のタップで循環し、
 *   片方を変えても他方は変わらない (直交性)。
 * - 「はじめる」で onStartGame に種別と選択が渡る。
 */
describe('TitleScene のモード/難易度選択 (Issue #108)', () => {
  let scene: TitleScene
  let started: { kind: string; mode: string; difficulty: string }[]

  beforeEach(() => {
    started = []
    scene = new TitleScene(
      () => undefined,
      null,
      (kind, selection) =>
        started.push({
          kind,
          mode: selection.mode,
          difficulty: selection.difficulty,
        })
    )
  })

  afterEach(() => {
    if (!scene.destroyed) scene.destroy()
  })

  interface EntryShape {
    label: string
    node: import('pixi.js').Container
  }
  function entryOf(label: string): EntryShape {
    const internals = scene as unknown as {
      entries: EntryShape[]
      setupEntries: EntryShape[]
    }
    const e = [...internals.entries, ...internals.setupEntries].find(
      x => x.label === label
    )
    if (!e) throw new Error(`メニュー行「${label}」が見つからない`)
    return e
  }

  function tap(label: string): void {
    entryOf(label).node.emit('pointertap', {} as FederatedPointerEvent)
  }

  it('DEF-03 (旧 TM-01): 既定の選択は タイムアタック / やさしい で、モード行ラベルもその表示になり、シングル開始にそのまま渡る', () => {
    expect(scene.getSelection()).toEqual({
      mode: 'timeAttack',
      difficulty: 'easy',
    })
    tap('シングル')
    expect(scene.getStage()).toBe('setup')
    expect(entryOf('モード：タイムアタック').node.visible).toBe(true)
    tap('はじめる')
    expect(started).toEqual([
      { kind: 'single', mode: 'timeAttack', difficulty: 'easy' },
    ])
  })

  it('MODE-01: GAME_MODE_LABELS のキーはちょうど [timeAttack, scoreAttack] で、ラベルは タイムアタック / スコアアタック (お題 は無い)', () => {
    expect(Object.keys(GAME_MODE_LABELS)).toEqual(['timeAttack', 'scoreAttack'])
    expect(GAME_MODE_LABELS.timeAttack).toBe('タイムアタック')
    expect(GAME_MODE_LABELS.scoreAttack).toBe('スコアアタック')
    expect(Object.values(GAME_MODE_LABELS)).not.toContain('お題')
  })

  it('MODE-02 (旧 TM-02): モード行のタップは周期 2 で タイムアタック→スコアアタック→タイムアタック… と循環し、「モード：お題」は決して現れない', () => {
    tap('バトル')
    const allTexts = (): string[] =>
      (
        scene as unknown as {
          setupEntries: { text: Text | null }[]
        }
      ).setupEntries.map(e => e.text?.text ?? '')
    const sequence: string[] = [scene.getSelection().mode]
    expect(allTexts()).not.toContain('モード：お題')
    // 4 回タップして周期 2 (timeAttack → scoreAttack → timeAttack → …) を見る。
    for (let i = 0; i < 4; i++) {
      tap(`モード：${GAME_MODE_LABELS[scene.getSelection().mode]}`)
      sequence.push(scene.getSelection().mode)
      expect(allTexts()).not.toContain('モード：お題')
    }
    expect(sequence).toEqual([
      'timeAttack',
      'scoreAttack',
      'timeAttack',
      'scoreAttack',
      'timeAttack',
    ])
    tap('はじめる')
    expect(started).toEqual([
      { kind: 'battle', mode: 'timeAttack', difficulty: 'easy' },
    ])
  })

  it('TM-03: 難易度行のタップで循環し、モードには影響しない (直交性)', () => {
    tap('シングル')
    // 既定モードは timeAttack (Issue #148)。難易度だけを回す。
    tap('難易度：やさしい')
    expect(scene.getSelection()).toEqual({
      mode: 'timeAttack',
      difficulty: 'normal',
    })
    tap('難易度：ふつう')
    expect(scene.getSelection()).toEqual({
      mode: 'timeAttack',
      difficulty: 'hard',
    })
    tap('はじめる')
    expect(started).toEqual([
      { kind: 'single', mode: 'timeAttack', difficulty: 'hard' },
    ])
  })

  it('TM-04: 「もどる」でメイン段へ戻り、開始しない', () => {
    tap('シングル')
    tap('もどる')
    expect(scene.getStage()).toBe('main')
    expect(started).toEqual([])
  })

  it('TM-05: 選択段ではメイン段の行が隠れ、選択段の行だけが見える', () => {
    tap('シングル')
    expect(entryOf('シングル').node.visible).toBe(false)
    expect(entryOf('はじめる').node.visible).toBe(true)
    expect(entryOf('モード：タイムアタック').node.visible).toBe(true)
  })
})

/**
 * モード/難易度選択の追加観点 (TD108, Issue #108)。
 */
describe('TitleScene の選択保持と開始マトリクス (TD108, Issue #108)', () => {
  const scenes: TitleScene[] = []
  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
  })

  function makeScene(): {
    scene: TitleScene
    started: { kind: string; mode: string; difficulty: string }[]
  } {
    const started: { kind: string; mode: string; difficulty: string }[] = []
    const scene = new TitleScene(
      () => undefined,
      null,
      (kind, selection) =>
        started.push({
          kind,
          mode: selection.mode,
          difficulty: selection.difficulty,
        })
    )
    scenes.push(scene)
    return { scene, started }
  }

  function tap(scene: TitleScene, label: string): void {
    const internals = scene as unknown as {
      entries: { label: string; node: import('pixi.js').Container }[]
      setupEntries: { label: string; node: import('pixi.js').Container }[]
      continueEntry: {
        label: string
        node: import('pixi.js').Container
      } | null
    }
    const all = [
      ...internals.entries,
      ...internals.setupEntries,
      ...(internals.continueEntry ? [internals.continueEntry] : []),
    ]
    const e = all.find(x => x.label === label)
    if (!e) throw new Error(`メニュー行「${label}」が見つからない`)
    e.node.emit('pointertap', {} as FederatedPointerEvent)
  }

  const MODE_LABEL: Record<string, string> = {
    timeAttack: 'モード：タイムアタック',
    scoreAttack: 'モード：スコアアタック',
  }
  const DIFFICULTY_LABEL: Record<string, string> = {
    easy: '難易度：やさしい',
    normal: '難易度：ふつう',
    hard: '難易度：むずかしい',
  }
  const MODES = ['timeAttack', 'scoreAttack'] as const
  const DIFFICULTIES = ['easy', 'normal', 'hard'] as const

  function cycleMode(scene: TitleScene, times: number): void {
    for (let i = 0; i < times; i++) {
      tap(scene, MODE_LABEL[scene.getSelection().mode])
    }
  }

  function cycleDifficulty(scene: TitleScene, times: number): void {
    for (let i = 0; i < times; i++) {
      tap(scene, DIFFICULTY_LABEL[scene.getSelection().difficulty])
    }
  }

  it('TD108-SEL-03: もどるで選択が保持され、バトルの選択段にも引き継がれる', () => {
    const { scene, started } = makeScene()
    tap(scene, 'シングル')
    cycleMode(scene, 1) // 既定 timeAttack から 1 タップで scoreAttack
    cycleDifficulty(scene, 2) // hard
    expect(scene.getSelection()).toEqual({
      mode: 'scoreAttack',
      difficulty: 'hard',
    })

    tap(scene, 'もどる')
    expect(scene.getStage()).toBe('main')
    expect(started).toEqual([])

    tap(scene, 'バトル')
    expect(scene.getStage()).toBe('setup')
    expect(scene.getPendingKind()).toBe('battle')
    expect(scene.getSelection()).toEqual({
      mode: 'scoreAttack',
      difficulty: 'hard',
    })

    tap(scene, 'はじめる')
    expect(started).toEqual([
      { kind: 'battle', mode: 'scoreAttack', difficulty: 'hard' },
    ])
  })

  it('DIFF-01 (旧 TD108-SEL-01): 2 モード × 3 難易度 × 2 種別 (12 通り) の開始マトリクスで onStartGame が正確な {kind, mode, difficulty} を受け取る', () => {
    for (const kindLabel of ['シングル', 'バトル'] as const) {
      const kind = kindLabel === 'シングル' ? 'single' : 'battle'
      MODES.forEach((mode, mi) => {
        DIFFICULTIES.forEach((difficulty, di) => {
          const { scene, started } = makeScene()
          tap(scene, kindLabel)
          cycleMode(scene, mi)
          cycleDifficulty(scene, di)
          tap(scene, 'はじめる')
          expect(started).toEqual([{ kind, mode, difficulty }])
        })
      })
    }
  })

  it('TD108-SEL-04: 開始が完了しても選択は保持される', () => {
    const { scene, started } = makeScene()
    tap(scene, 'シングル')
    cycleMode(scene, 1) // scoreAttack (既定から 1 タップ)
    cycleDifficulty(scene, 2)
    tap(scene, 'はじめる')
    expect(started).toHaveLength(1)
    expect(scene.getStage()).toBe('main')
    expect(scene.getSelection()).toEqual({
      mode: 'scoreAttack',
      difficulty: 'hard',
    })
    // 再度選択段を開いても同じ選択から始まる。
    tap(scene, 'バトル')
    expect(scene.getSelection()).toEqual({
      mode: 'scoreAttack',
      difficulty: 'hard',
    })
  })

  it('TD108-SEL-05: 選択段の行も portrait レイアウトに追随する', () => {
    const { scene } = makeScene()
    scene.applyLayout(420, 740)
    const internals = scene as unknown as {
      entries: { centerY: number }[]
      setupEntries: { centerY: number; node: import('pixi.js').Container }[]
    }
    tap(scene, 'シングル')
    // Issue #224 / #228: 行 0-2 は右下スタック [167, 229, 311]、行 3 (もどる) は左上。
    expect(internals.setupEntries.map(e => e.centerY)).toEqual([
      167, 229, 311, -293.5483870967742,
    ])
    expect(internals.setupEntries.map(e => e.node.y)).toEqual([
      167, 229, 311, -293.5483870967742,
    ])
    // メイン段は Issue #112 で右下配置 (4 行) になった。
    expect(internals.entries.map(e => e.centerY)).toEqual([125, 187, 249, 311])
    for (const e of internals.setupEntries) expect(e.node.visible).toBe(true)
  })
})

describe('TitleScene の選択段キーボード操作 (TD108, Issue #108)', () => {
  let keyboard: KeyboardManager
  let scene: TitleScene
  let started: { kind: string; mode: string; difficulty: string }[]
  let unsub: () => void

  beforeEach(() => {
    started = []
    scene = new TitleScene(
      () => undefined,
      null,
      (kind, selection) =>
        started.push({
          kind,
          mode: selection.mode,
          difficulty: selection.difficulty,
        })
    )
    keyboard = new KeyboardManager()
    keyboard.attach(window)
    unsub = scene.attachInputs(keyboard)
  })

  afterEach(() => {
    unsub()
    keyboard.detach()
    if (!scene.destroyed) scene.destroy()
  })

  function fire(key: string): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    )
  }

  it('MODE-03 (旧 TD108-SEL-02): 選択段では 1 = モード循環 (周期 2)、2 = 難易度循環で、軸は独立し、未対応キーは何もしない', () => {
    fire('1') // メイン段: シングルの選択段へ
    expect(scene.getStage()).toBe('setup')
    expect(scene.getSelection()).toEqual({
      mode: 'timeAttack',
      difficulty: 'easy',
    })

    // モードは周期 2 で wrap する (timeAttack → scoreAttack → timeAttack → scoreAttack)。
    fire('1')
    expect(scene.getSelection().mode).toBe('scoreAttack')
    fire('1')
    expect(scene.getSelection().mode).toBe('timeAttack')
    fire('1')
    expect(scene.getSelection().mode).toBe('scoreAttack')
    // モードを回しても難易度は easy のまま。
    expect(scene.getSelection().difficulty).toBe('easy')

    // 難易度も wrap し、モードには影響しない。
    fire('2')
    expect(scene.getSelection().difficulty).toBe('normal')
    fire('2')
    expect(scene.getSelection().difficulty).toBe('hard')
    fire('2')
    expect(scene.getSelection().difficulty).toBe('easy')
    expect(scene.getSelection().mode).toBe('scoreAttack')

    // 3 / 4 は選択段では割り当てが無く、選択を変えず開始もしない
    // (問題段へはメイン段からのみ進む、Issue #187)。
    fire('3')
    fire('4')
    expect(scene.getStage()).toBe('setup')
    // 未対応キーは選択を変えず、開始もしない。
    fire('a')
    expect(scene.getSelection()).toEqual({
      mode: 'scoreAttack',
      difficulty: 'easy',
    })
    expect(scene.getStage()).toBe('setup')
    expect(started).toEqual([])
  })
})

/**
 * TitleScene.applyLayout のユニットテスト (Issue #85 追加スコープ)。
 *
 * 配置の実値は layout.ts の titleLayout が決める (layout.test.ts で固定)。
 * ここでは「シーン側がその値を表示オブジェクトへ正しく反映し、往復や
 * 連続適用でも壊れないこと」を守る。内部状態 (entries / underline)
 * は private のため、テスト用に型を緩めて参照する。
 */
describe('TitleScene.applyLayout (Issue #85)', () => {
  interface EntryShape {
    node: import('pixi.js').Container
    centerY: number
    hitArea: { x: number; y: number; width: number; height: number }
    displayWidth: number
    displayHeight: number
  }
  interface TitleInternals {
    entries: EntryShape[]
    setupEntries: EntryShape[]
    underline: Graphics
    bgSprite: unknown
    logoSprite: unknown
  }
  const internals = (s: TitleScene): TitleInternals =>
    s as unknown as TitleInternals

  let scene: TitleScene
  afterEach(() => {
    if (!scene.destroyed) scene.destroy()
  })

  function makeScene(): TitleScene {
    scene = new TitleScene(() => {})
    return scene
  }

  /** 下線 Graphics に描かれた線の y (線幅 1 のため bounds 中心)。 */
  function underlineLineY(s: TitleScene): number {
    const b = internals(s).underline.getLocalBounds()
    return (b.minY + b.maxY) / 2
  }

  it('TC-85-T-10: portrait 適用でメイン段 4 行の centerY / node.y が 125,187,249,311、hitArea は height 62・y −31', () => {
    const s = makeScene()
    s.applyLayout(420, 740)
    const { entries } = internals(s)
    expect(entries.map(e => e.centerY)).toEqual([125, 187, 249, 311])
    expect(entries.map(e => e.node.y)).toEqual([125, 187, 249, 311])
    for (const e of entries) {
      expect(e.hitArea.height).toBe(62)
      expect(e.hitArea.y).toBe(-31)
      expect(e.node.x).toBe(202) // 右端アンカー (420/2 − 8、Issue #193)
    }
  })

  it('TC-85-T-11: landscape→portrait→landscape の往復で全項目の y・hitArea が初期値に完全復帰する', () => {
    const s = makeScene()
    s.applyLayout(420, 740)
    s.applyLayout(800, 650)
    const { entries } = internals(s)
    entries.forEach((e, i) => {
      expect(e.centerY).toBe(87 + i * 60)
      expect(e.node.y).toBe(87 + i * 60)
      expect(e.hitArea.height).toBe(60)
      expect(e.hitArea.y).toBe(-30)
      expect(e.node.x).toBe(392)
    })
  })

  it('TC-85-T-12: portrait 適用で選択段の行は Issue #228 の配置 (167,229,311、もどるは左上) に追随する (Issue #224)', () => {
    const s = makeScene()
    s.applyLayout(420, 740)
    const { setupEntries } = internals(s) as unknown as {
      setupEntries: EntryShape[]
    }
    expect(setupEntries.map(e => e.centerY)).toEqual([
      167, 229, 311, -293.5483870967742,
    ])
  })

  it('TC-85-T-14: applyLayout(420, 740) の連続適用は冪等で、要素の二重追加もない', () => {
    const s = makeScene()
    s.applyLayout(420, 740)
    const { entries } = internals(s)
    const snapshot = {
      centers: entries.map(e => e.centerY),
      childCount: s.children.length,
    }
    s.applyLayout(420, 740)
    expect(entries.map(e => e.centerY)).toEqual(snapshot.centers)
    expect(s.children.length).toBe(snapshot.childCount)
  })

  it('TC-85-T-15: hover 中に applyLayout しても、次回 update() で下線が新しい行位置に描かれる', () => {
    const s = makeScene()
    const { entries } = internals(s)
    const entry = entries[3] // 「設定」: landscape 中心 267 → portrait 311
    entry.displayWidth = 120
    entry.node.emit('pointerover', {} as FederatedPointerEvent)
    s.applyLayout(420, 740)
    // テクスチャ null 環境では実表示高さが引けないため、portrait の
    // menuImageHeight (84) を displayHeight として固定する (cap 非発動
    // の実環境では placeMenuImageEntry がこの値を入れる)。
    entry.displayHeight = 84
    s.update(16)
    // 画像行の下線 y = centerY + displayHeight(84) × 0.34
    // (= cap 非発動時は従来の menuImageHeight 基準と等価)。
    expect(underlineLineY(s)).toBeCloseTo(311 + 84 * 0.34, 5)
  })

  it('TC-85-T-18: fit cap で縮小した行の hover 下線 y は menuImageHeight ではなく実表示高さ (displayHeight) × 0.34 に追随する (Issue #319 レビュー追随)', () => {
    const s = makeScene()
    const { entries } = internals(s)
    const entry = entries[3] // 「設定」: landscape 中心 267
    // cap 発動時の表示寸法を固定する (en CHALLENGE 行・ビュー幅 360:
    // 表示幅 344 / 表示高さ 195 × 344/852 ≈ 78.73)。
    entry.displayWidth = 344
    entry.displayHeight = 195 * (344 / 852)
    entry.node.emit('pointerover', {} as FederatedPointerEvent)
    s.update(16)
    expect(underlineLineY(s)).toBeCloseTo(267 + entry.displayHeight * 0.34, 5)
    // 従来式 (menuImageHeight 88 基準) とは一致しないことも固定する。
    expect(underlineLineY(s)).not.toBeCloseTo(267 + 88 * 0.34, 5)
  })

  it('TC-85-T-16: テクスチャ null 環境で applyLayout(420, 740) が例外なく完了する', () => {
    const s = makeScene()
    // テスト環境では plates のテクスチャは未生成 (前提条件の明示)。
    expect(internals(s).bgSprite).toBeNull()
    expect(internals(s).logoSprite).toBeNull()
    expect(() => s.applyLayout(420, 740)).not.toThrow()
    expect(internals(s).entries.map(e => e.centerY)).toEqual([
      125, 187, 249, 311,
    ])
  })

  it('TC-85-T-17: applyLayout 前後で console.error / warn が増えない', () => {
    const s = makeScene()
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      s.applyLayout(420, 740)
      s.applyLayout(800, 650)
      expect(errSpy).not.toHaveBeenCalled()
      expect(warnSpy).not.toHaveBeenCalled()
    } finally {
      errSpy.mockRestore()
      warnSpy.mockRestore()
    }
  })

  it('TC-85-T-18: 生成直後に applyLayout(420, 740) を 1 回呼ぶだけで portrait 配置になる', () => {
    const s = makeScene()
    s.applyLayout(420, 740)
    const { entries } = internals(s)
    expect(entries.map(e => e.centerY)).toEqual([125, 187, 249, 311])
  })

  it('TC-99-T-01: portrait 適用でロゴ画像が左上 (logoX=−190, logoY=−350) に logoWidth 380 で配置される (Issue #112)', () => {
    const s = makeScene()
    const applied: number[] = []
    const fakeLogo = {
      texture: { width: 3104, height: 296 },
      x: 0,
      y: 0,
      scale: {
        set: (v: number) => {
          applied.push(v)
        },
      },
    }
    ;(internals(s) as { logoSprite: unknown }).logoSprite = fakeLogo
    s.applyLayout(420, 740)
    expect(applied[applied.length - 1]).toBeCloseTo(380 / 2976, 10)
    // Issue #194: スプライト左上はグリフ左上 (-190, -350) から余白 64px 分を引いた位置。
    expect(fakeLogo.x).toBeCloseTo(-190 - 64 * (380 / 2976), 10)
    expect(fakeLogo.y).toBeCloseTo(-350 - 64 * (380 / 2976), 10)
  })

  it('TC-99-T-02: 非標準寸法 (800×700) ではロゴ・メニューが端アンカーで −25→+25 方向へずれ、選択段も下端アンカーで追随する (Issue #99 / #112)', () => {
    const s = makeScene()
    const t = internals(s)
    // 前提: 生成直後は 800×650 の配置。
    expect(t.entries.map(e => e.centerY)).toEqual([87, 147, 207, 267])

    s.applyLayout(800, 700)

    // メイン段は下端アンカーのため viewH の +50 に追従して +25 ずれる。
    expect(t.entries.map(e => e.centerY)).toEqual([112, 172, 232, 292])
    expect(t.entries.map(e => e.node.y)).toEqual([112, 172, 232, 292])
    for (const e of t.entries) {
      expect(e.hitArea.height).toBe(60)
      expect(e.hitArea.y).toBe(-30)
    }
    // 選択段は Issue #224 で下端アンカーのため 800×700 では下へずれる
    // (Issue #228: setupStartY 152 → [152, 212, 292])。
    const { setupEntries } = internals(s) as unknown as {
      setupEntries: EntryShape[]
    }
    expect(setupEntries.map(e => e.centerY)).toEqual([
      152, 212, 292, -261.1290322580645,
    ])
  })

  it('TC-99-T-03: 800×650 → 800×700 → 800×650 の往復で全て完全復帰し、800×700 の二重適用は冪等 (Issue #99)', () => {
    const s = makeScene()
    const t = internals(s)
    const snap = () => ({
      centers: t.entries.map(e => e.centerY),
      nodeYs: t.entries.map(e => e.node.y),
      nodeXs: t.entries.map(e => e.node.x),
      hitYs: t.entries.map(e => e.hitArea.y),
      hitHeights: t.entries.map(e => e.hitArea.height),
    })
    const initial = snap()

    s.applyLayout(800, 700)
    const mid = snap()
    expect(mid.centers).toEqual([112, 172, 232, 292])
    s.applyLayout(800, 700) // 二重適用
    expect(snap()).toEqual(mid)

    s.applyLayout(800, 650)
    expect(snap()).toEqual(initial)
  })

  it('TC-193-T-01: 既定 landscape (800×650) ではメイン段と「つづきから」の全行が右端 392 に揃い、hitArea の絶対範囲は [72, 392] (Issue #193)', () => {
    const s = makeScene()
    const t = internals(s) as unknown as {
      entries: EntryShape[]
      continueEntry: EntryShape | null
    }
    if (!t.continueEntry) throw new Error('「つづきから」行が見つからない')
    const all = [...t.entries, t.continueEntry]
    for (const e of all) {
      expect(e.node.x).toBe(392)
      expect(e.node.x).toBe(titleLayout(800, 650).menuRightX)
      expect(e.hitArea.x).toBe(-320)
      expect(e.hitArea.y).toBe(-30)
      expect(e.hitArea.width).toBe(320)
      expect(e.hitArea.height).toBe(60)
      expect(e.node.x + e.hitArea.x).toBe(72)
      expect(e.node.x + e.hitArea.x + e.hitArea.width).toBe(392)
    }
    expect(t.entries.map(e => e.centerY)).toEqual([87, 147, 207, 267])
    expect(t.continueEntry.centerY).toBe(27)
    expect(t.continueEntry.node.x).toBe(392)
  })

  it('TC-193-T-02: portrait (420×740) ではメイン段と「つづきから」の全行が右端 202 に揃い、hitArea の絶対範囲は [-118, 202] (Issue #193)', () => {
    const s = makeScene()
    s.applyLayout(420, 740)
    const t = internals(s) as unknown as {
      entries: EntryShape[]
      continueEntry: EntryShape | null
    }
    if (!t.continueEntry) throw new Error('「つづきから」行が見つからない')
    const all = [...t.entries, t.continueEntry]
    for (const e of all) {
      expect(e.node.x).toBe(202)
      expect(e.node.x).toBe(titleLayout(420, 740).menuRightX)
      expect(e.hitArea.x).toBe(-320)
      expect(e.hitArea.y).toBe(-31)
      expect(e.hitArea.width).toBe(320)
      expect(e.hitArea.height).toBe(62)
      expect(e.node.x + e.hitArea.x).toBe(-118)
      expect(e.node.x + e.hitArea.x + e.hitArea.width).toBe(202)
    }
    expect(t.entries.map(e => e.centerY)).toEqual([125, 187, 249, 311])
    expect(t.continueEntry.centerY).toBe(63)
    expect(t.continueEntry.node.x).toBe(202)
  })

  it('TC-193-T-03: 同一シーンでの向き切替往復 (800×650 → 420×740 → 800×650) でメニュー右端は 392 → 202 → 392、ロゴのスプライト左端はグリフ左端 (−380 → −190 → −380) から余白分ずれた位置と動き、残留が無い (Issue #193 / #194)', () => {
    const s = makeScene()
    const t = internals(s) as unknown as {
      entries: EntryShape[]
      continueEntry: EntryShape | null
    }
    if (!t.continueEntry) throw new Error('「つづきから」行が見つからない')
    const all = [...t.entries, t.continueEntry]
    // ロゴは TC-99-T-01 と同じスタブ差し込みで追う (実テクスチャは
    // テスト環境では未生成)。
    const logoScales: number[] = []
    const fakeLogo = {
      texture: { width: 3104, height: 296 },
      x: 0,
      y: 0,
      scale: {
        set: (v: number) => {
          logoScales.push(v)
        },
      },
    }
    ;(internals(s) as { logoSprite: unknown }).logoSprite = fakeLogo

    const snap = () => ({
      menuRightXs: all.map(e => e.node.x),
      centers: all.map(e => e.centerY),
      nodeYs: all.map(e => e.node.y),
      hitAreas: all.map(e => ({ ...e.hitArea })),
      logoX: fakeLogo.x,
      logoY: fakeLogo.y,
      logoScale: logoScales[logoScales.length - 1],
      childCount: s.children.length,
    })

    s.applyLayout(800, 650)
    const initial = snap()
    expect(initial.menuRightXs).toEqual([392, 392, 392, 392, 392])
    // Issue #194: スプライト左上はグリフ左上 (-380) から余白 64px 分を引いた位置。
    expect(initial.logoX).toBeCloseTo(-380 - 64 * (600 / 2976), 10)

    s.applyLayout(420, 740)
    const portrait = snap()
    expect(portrait.menuRightXs).toEqual([202, 202, 202, 202, 202])
    expect(portrait.logoX).toBeCloseTo(-190 - 64 * (380 / 2976), 10)

    s.applyLayout(800, 650)
    // 往復後は初期スナップショットと完全一致する (残留なし)。
    expect(snap()).toEqual(initial)
  })

  it('TC-186-T-03: landscape ではロゴは従来通り左上 (−380, −305) に logoWidth 600 のスケールで配置される (Issue #186)', () => {
    const s = makeScene()
    const applied: number[] = []
    const fakeLogo = {
      texture: { width: 3104, height: 296 },
      x: 0,
      y: 0,
      scale: {
        set: (v: number) => {
          applied.push(v)
        },
      },
    }
    ;(internals(s) as { logoSprite: unknown }).logoSprite = fakeLogo
    s.applyLayout(800, 650)
    // Issue #194: スプライト左上はグリフ左上 (-380, -305) から余白 64px 分を引いた位置。
    expect(fakeLogo.x).toBeCloseTo(-380 - 64 * (600 / 2976), 10)
    expect(fakeLogo.y).toBeCloseTo(-305 - 64 * (600 / 2976), 10)
    expect(applied[applied.length - 1]).toBeCloseTo(600 / 2976, 10)
  })
})

/**
 * シーン独立性と cover / ロゴ追随 (Issue #85 観点 E)。
 *
 * TC-85-X-02 / X-03: 実テクスチャは plates モジュール内部の private 変数で、
 * 差し替え手段が公開されていないため単体テストからは注入できない。
 * 代わりに applyLayout が参照する private フィールド (bgSprite /
 * logoSprite) へ寸法を持つスタブを差し込み、applyLayout の cover 計算と
 * ロゴ追随そのものを検証する (実テクスチャでの見た目は実機確認の範囲)。
 */
describe('TitleScene / OptionsScene の独立性と cover (Issue #85)', () => {
  const scenes: (TitleScene | OptionsScene)[] = []
  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
  })

  it('TC-85-X-01: Title に portrait・Options に landscape を (逆順でも) 適用しても互いの配置に影響がない', () => {
    const title = new TitleScene(() => {})
    const options = new OptionsScene({ onBack: () => {} })
    scenes.push(title, options)
    const titleEntries = (
      title as unknown as { entries: { centerY: number }[] }
    ).entries
    const opt = options as unknown as {
      heading: Text
      soundRow: { centerY: number }
      languageRow: { centerY: number }
      backRow: { centerY: number }
    }

    // 先に Options (landscape)、後から Title (portrait) の順で適用。
    options.applyLayout(800, 650)
    title.applyLayout(420, 740)
    expect(titleEntries.map(e => e.centerY)).toEqual([125, 187, 249, 311])
    expect(opt.heading.y).toBe(-110)
    expect(opt.soundRow.centerY).toBe(207)
    expect(opt.languageRow.centerY).toBe(267)
    expect(opt.backRow.centerY).toBe(-294)

    // 逆順 (Title を先に landscape、Options を後に portrait) でも独立。
    title.applyLayout(800, 650)
    options.applyLayout(420, 740)
    expect(titleEntries.map(e => e.centerY)).toEqual([87, 147, 207, 267])
    expect(opt.heading.y).toBe(-216)
    expect(opt.soundRow.centerY).toBe(249)
    expect(opt.languageRow.centerY).toBe(311)
    expect(opt.backRow.centerY).toBe(-339)
  })

  it('TC-85-X-02: bgSprite (タイトル専用プレート) の cover スケールは portrait で max(420/texW, 740/texH) になりフレーム全体を覆う', () => {
    const title = new TitleScene(() => {})
    scenes.push(title)
    const applied: number[] = []
    const fakeEnv = {
      texture: { width: 200, height: 100 },
      scale: {
        set: (s: number) => {
          applied.push(s)
        },
      },
    }
    ;(title as unknown as { bgSprite: unknown }).bgSprite = fakeEnv
    title.applyLayout(420, 740)
    const scale = applied[applied.length - 1]
    expect(scale).toBe(Math.max(420 / 200, 740 / 100))
    expect(scale).toBeCloseTo(7.4, 10)
    // cover の担保: 拡大後のテクスチャがフレームの両辺以上を覆う。
    expect(200 * scale).toBeGreaterThanOrEqual(420)
    expect(100 * scale).toBeGreaterThanOrEqual(740)
  })

  it('TC-85-X-03: logoSprite が portrait で logoWidth 380 に追随し、左上 (−190, −350) に置かれる (Issue #112)', () => {
    const title = new TitleScene(() => {})
    scenes.push(title)
    const logoScales: number[] = []
    const fakeLogo = {
      texture: { width: 3104, height: 296 },
      x: 0,
      y: 0,
      scale: {
        set: (v: number) => {
          logoScales.push(v)
        },
      },
    }
    ;(title as unknown as { logoSprite: unknown }).logoSprite = fakeLogo
    title.applyLayout(420, 740)
    expect(logoScales[logoScales.length - 1]).toBeCloseTo(380 / 2976, 10)
    // Issue #194: スプライト左上はグリフ左上 (-190, -350) から余白 64px 分を引いた位置。
    expect(fakeLogo.x).toBeCloseTo(-190 - 64 * (380 / 2976), 10)
    expect(fakeLogo.y).toBeCloseTo(-350 - 64 * (380 / 2976), 10)
  })

  it('TC-99-X-04: cover の律速辺が反転する — 正方形テクスチャでは 420×740 で縦辺律速 (7.4)、1000×650 で横辺律速 (10)。800×700 でもロゴは logoWidth 600・左上 (−380, −330) を保つ (Issue #99 / #112)', () => {
    const title = new TitleScene(() => {})
    scenes.push(title)
    const envApplied: number[] = []
    const fakeEnv = {
      texture: { width: 100, height: 100 },
      scale: {
        set: (v: number) => {
          envApplied.push(v)
        },
      },
    }
    ;(title as unknown as { bgSprite: unknown }).bgSprite = fakeEnv

    // portrait: max(420/100, 740/100) = 7.4 (縦辺が律速)。
    title.applyLayout(420, 740)
    expect(envApplied[envApplied.length - 1]).toBeCloseTo(
      Math.max(420 / 100, 740 / 100),
      10
    )
    expect(envApplied[envApplied.length - 1]).toBeCloseTo(7.4, 10)
    // 幅広の非標準寸法: max(1000/100, 650/100) = 10 (横辺が律速へ反転)。
    title.applyLayout(1000, 650)
    expect(envApplied[envApplied.length - 1]).toBeCloseTo(
      Math.max(1000 / 100, 650 / 100),
      10
    )
    expect(envApplied[envApplied.length - 1]).toBeCloseTo(10, 10)

    // ロゴは landscape 構図では幅 600 固定: 800×700 でも
    // スケール 600/texW、左上は上端・左端アンカーで (−380, −330)。
    const logoScales: number[] = []
    const fakeLogo = {
      texture: { width: 3104, height: 296 },
      x: 0,
      y: 0,
      scale: {
        set: (v: number) => {
          logoScales.push(v)
        },
      },
    }
    ;(title as unknown as { logoSprite: unknown }).logoSprite = fakeLogo
    title.applyLayout(800, 700)
    expect(logoScales[logoScales.length - 1]).toBeCloseTo(600 / 2976, 10)
    // Issue #194: スプライト左上はグリフ左上 (-380, -330) から余白 64px 分を引いた位置。
    expect(fakeLogo.x).toBeCloseTo(-380 - 64 * (600 / 2976), 10)
    expect(fakeLogo.y).toBeCloseTo(-330 - 64 * (600 / 2976), 10)
  })
})

/**
 * 「つづきから」行のテスト (Issue #133)。
 *
 * - 既定 (セーブなし相当) では行は非表示で、タップ / C キーでも発火しない。
 * - setContinueAvailable(true) でメイン段にだけ行が現れ、タップ / C キーで
 *   onContinue が発火する。選択段では行は隠れる。
 * - 行の位置はメイン段先頭行の 1 行上 (同じ行ピッチ)、メイン段 4 行の
 *   配置は変わらない。
 */
describe('TitleScene の「つづきから」行 (Issue #133)', () => {
  let keyboard: KeyboardManager
  let scene: TitleScene
  let continued: number
  let unsub: () => void

  beforeEach(() => {
    continued = 0
    scene = new TitleScene(
      () => undefined,
      null,
      null,
      () => {
        continued++
      }
    )
    keyboard = new KeyboardManager()
    keyboard.attach(window)
    unsub = scene.attachInputs(keyboard)
  })

  afterEach(() => {
    unsub()
    keyboard.detach()
    if (!scene.destroyed) scene.destroy()
  })

  function fire(key: string): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    )
  }

  interface ContinueEntryShape {
    label: string
    node: import('pixi.js').Container
    centerY: number
    hitArea: Rectangle
  }
  function continueEntry(): ContinueEntryShape {
    const e = (scene as unknown as { continueEntry: ContinueEntryShape | null })
      .continueEntry
    if (!e) throw new Error('「つづきから」行が見つからない')
    return e
  }

  it('T133-01: 既定では「つづきから」行は非表示で、タップ / C キーでも発火しない', () => {
    expect(scene.getContinueAvailable()).toBe(false)
    expect(continueEntry().node.visible).toBe(false)
    continueEntry().node.emit('pointertap', {} as FederatedPointerEvent)
    fire('c')
    expect(continued).toBe(0)
  })

  it('T133-02: setContinueAvailable(true) で行が現れ、タップで onContinue が発火する', () => {
    scene.setContinueAvailable(true)
    expect(scene.getContinueAvailable()).toBe(true)
    expect(continueEntry().node.visible).toBe(true)
    continueEntry().node.emit('pointertap', {} as FederatedPointerEvent)
    expect(continued).toBe(1)
  })

  it('T133-03: C キーでも onContinue が発火する (キーボード経路)', () => {
    scene.setContinueAvailable(true)
    fire('c')
    expect(continued).toBe(1)
  })

  it('T133-04: 「つづきから」行はメイン段先頭の 1 行上で、メイン段 4 行の配置は不変', () => {
    scene.setContinueAvailable(true)
    // landscape: メニュー先頭 87、行ピッチ 60 → つづきからは 27。
    expect(continueEntry().centerY).toBe(27)
    const mainYs = (
      scene as unknown as { entries: { centerY: number }[] }
    ).entries
      .map(e => e.centerY)
      .sort((a, b) => a - b)
    expect(mainYs).toEqual([87, 147, 207, 267])
    // portrait でも同じ規則 (先頭 125、ピッチ 62 → 63)。
    scene.applyLayout(420, 740)
    expect(continueEntry().centerY).toBe(63)
  })

  it('T133-05: 選択段では「つづきから」行は隠れ、メイン段へ戻ると再び現れる', () => {
    scene.setContinueAvailable(true)
    fire('1') // シングルの選択段へ
    expect(scene.getStage()).toBe('setup')
    expect(continueEntry().node.visible).toBe(false)
    fire('Escape') // メイン段へもどる
    expect(scene.getStage()).toBe('main')
    expect(continueEntry().node.visible).toBe(true)
  })

  it('T133-06: setContinueAvailable(false) で行が消え、発火もしなくなる', () => {
    scene.setContinueAvailable(true)
    scene.setContinueAvailable(false)
    expect(continueEntry().node.visible).toBe(false)
    fire('c')
    expect(continued).toBe(0)
  })
})

/**
 * 「つづきから」の追加観点 (TC133, Issue #133)。
 *
 * T133-01〜06 (上記) が行の表示・基本発火・配置を固定しているのに対し、
 * ここでは以下の観点を固定する:
 * - つづきから発火が onSelect / onStartGame を巻き込まないこと (TC133-01)。
 * - onContinue 未注入 (フォールバック構成) でも安全で、新規開始もしない
 *   こと (TC133-02)。
 * - つづきからが #108 の選択状態 (モード / 難易度) を乱さないこと
 *   (TC133-03)。
 * - 候補がある状態で通常開始 (シングル / バトル) すると、候補ではなく
 *   選択段で選んだラン設定で onStartGame が発火すること (TC133-04)。
 * - 候補行がシングル / バトルどちらの選択段でも隠れ、もどるで戻ること
 *   (TC133-05、T133-05 はシングル段のみだった分の拡張)。
 * - キーボード経路: 候補があっても Enter / 1 / 2 / 3 の意味は従来通りで、
 *   C (大文字) だけがつづきからになること (TC133-09)。
 * - 候補行の hitArea が隣接行と重ならないこと (TC133-11。中心 y 自体は
 *   T133-04 が固定済み)。
 * - 候補行が専用 action 'continue' で構築され、タップ経路が onTap に
 *   依存せず 'single' (新規開始) へ流れないこと (TC133-12)。
 */
describe('TitleScene の「つづきから」追加観点 (TC133, Issue #133)', () => {
  let keyboard: KeyboardManager
  const scenes: TitleScene[] = []
  const unsubs: (() => void)[] = []

  beforeEach(() => {
    keyboard = new KeyboardManager()
    keyboard.attach(window)
  })

  afterEach(() => {
    for (const u of unsubs.splice(0)) u()
    keyboard.detach()
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
  })

  interface Recorder {
    selected: TitleAction[]
    started: { kind: string; mode: string; difficulty: string }[]
    continued: number
  }

  function makeScene(
    opts: { withStart?: boolean; withContinue?: boolean } = {}
  ): { scene: TitleScene; rec: Recorder } {
    const rec: Recorder = { selected: [], started: [], continued: 0 }
    const scene = new TitleScene(
      action => rec.selected.push(action),
      null,
      opts.withStart === false
        ? null
        : (kind, selection) =>
            rec.started.push({
              kind,
              mode: selection.mode,
              difficulty: selection.difficulty,
            }),
      opts.withContinue === false
        ? null
        : () => {
            rec.continued++
          }
    )
    scenes.push(scene)
    unsubs.push(scene.attachInputs(keyboard))
    return { scene, rec }
  }

  function fire(key: string): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    )
  }

  function tap(scene: TitleScene, label: string): void {
    const internals = scene as unknown as {
      entries: { label: string; node: import('pixi.js').Container }[]
      setupEntries: { label: string; node: import('pixi.js').Container }[]
      continueEntry: {
        label: string
        node: import('pixi.js').Container
      } | null
    }
    const all = [
      ...internals.entries,
      ...internals.setupEntries,
      ...(internals.continueEntry ? [internals.continueEntry] : []),
    ]
    const e = all.find(x => x.label === label)
    if (!e) throw new Error(`メニュー行「${label}」が見つからない`)
    e.node.emit('pointertap', {} as FederatedPointerEvent)
  }

  function rowVisible(scene: TitleScene, label: string): boolean {
    const internals = scene as unknown as {
      entries: { label: string; node: import('pixi.js').Container }[]
      setupEntries: { label: string; node: import('pixi.js').Container }[]
      continueEntry: {
        label: string
        node: import('pixi.js').Container
      } | null
    }
    const all = [
      ...internals.entries,
      ...internals.setupEntries,
      ...(internals.continueEntry ? [internals.continueEntry] : []),
    ]
    const e = all.find(x => x.label === label)
    if (!e) throw new Error(`メニュー行「${label}」が見つからない`)
    return e.node.visible
  }

  const MODE_LABEL: Record<string, string> = {
    timeAttack: 'モード：タイムアタック',
    scoreAttack: 'モード：スコアアタック',
  }
  const DIFFICULTY_LABEL: Record<string, string> = {
    easy: '難易度：やさしい',
    normal: '難易度：ふつう',
    hard: '難易度：むずかしい',
  }

  it('TC133-01: 「つづきから」のタップは onContinue をちょうど 1 回だけ発火し、onSelect / onStartGame は発火しない', () => {
    const { scene, rec } = makeScene()
    scene.setContinueAvailable(true)
    tap(scene, 'つづきから')
    expect(rec.continued).toBe(1)
    expect(rec.selected).toEqual([])
    expect(rec.started).toEqual([])
    // つづきからは段遷移ではない: メイン段のまま。
    expect(scene.getStage()).toBe('main')
  })

  it('TC133-02: onContinue 未注入 (onSelect のみ) でも候補行のタップ / C キーは例外なく、新規開始もしない', () => {
    const { scene, rec } = makeScene({ withStart: false, withContinue: false })
    scene.setContinueAvailable(true)
    // 行自体は候補ありとして表示される (表示可否は setContinueAvailable のみで決まる)。
    expect(rowVisible(scene, 'つづきから')).toBe(true)
    expect(() => tap(scene, 'つづきから')).not.toThrow()
    expect(() => fire('c')).not.toThrow()
    // フォールバック先は無い: onSelect も呼ばれず、段もメインのまま。
    expect(rec.selected).toEqual([])
    expect(rec.started).toEqual([])
    expect(scene.getStage()).toBe('main')
    expect(scene.getContinueAvailable()).toBe(true)
  })

  it('TC133-03: つづきからを選んでも #108 の選択 (モード / 難易度) は変わらず、段はメインのまま', () => {
    const { scene, rec } = makeScene()
    scene.setContinueAvailable(true)
    tap(scene, 'シングル')
    tap(scene, MODE_LABEL[scene.getSelection().mode]) // 既定 timeAttack → scoreAttack
    tap(scene, DIFFICULTY_LABEL[scene.getSelection().difficulty]) // → normal
    tap(scene, DIFFICULTY_LABEL[scene.getSelection().difficulty]) // → hard
    expect(scene.getSelection()).toEqual({
      mode: 'scoreAttack',
      difficulty: 'hard',
    })
    tap(scene, 'もどる')
    tap(scene, 'つづきから')
    expect(rec.continued).toBe(1)
    expect(scene.getSelection()).toEqual({
      mode: 'scoreAttack',
      difficulty: 'hard',
    })
    expect(scene.getStage()).toBe('main')
  })

  it('TC133-04: 候補があっても通常開始は選択段のラン設定で発火し、候補は消費されない (シングル / バトル)', () => {
    const single = makeScene()
    single.scene.setContinueAvailable(true)
    tap(single.scene, 'シングル')
    tap(single.scene, MODE_LABEL[single.scene.getSelection().mode])
    tap(single.scene, DIFFICULTY_LABEL[single.scene.getSelection().difficulty])
    tap(single.scene, 'はじめる')
    expect(single.rec.started).toEqual([
      { kind: 'single', mode: 'scoreAttack', difficulty: 'normal' },
    ])
    expect(single.rec.continued).toBe(0)
    expect(single.rec.selected).toEqual([])

    const battle = makeScene()
    battle.scene.setContinueAvailable(true)
    tap(battle.scene, 'バトル')
    tap(battle.scene, 'はじめる')
    expect(battle.rec.started).toEqual([
      { kind: 'battle', mode: 'timeAttack', difficulty: 'easy' },
    ])
    expect(battle.rec.continued).toBe(0)
    expect(battle.rec.selected).toEqual([])
  })

  it('TC133-05: 候補行はシングル / バトルどちらの選択段でも隠れ、「もどる」でメイン段に戻ると再び現れる', () => {
    const { scene } = makeScene()
    scene.setContinueAvailable(true)
    expect(rowVisible(scene, 'つづきから')).toBe(true)

    tap(scene, 'シングル')
    expect(scene.getStage()).toBe('setup')
    expect(scene.getPendingKind()).toBe('single')
    expect(rowVisible(scene, 'つづきから')).toBe(false)
    tap(scene, 'もどる')
    expect(scene.getStage()).toBe('main')
    expect(rowVisible(scene, 'つづきから')).toBe(true)

    tap(scene, 'バトル')
    expect(scene.getStage()).toBe('setup')
    expect(scene.getPendingKind()).toBe('battle')
    expect(rowVisible(scene, 'つづきから')).toBe(false)
    tap(scene, 'もどる')
    expect(scene.getStage()).toBe('main')
    expect(rowVisible(scene, 'つづきから')).toBe(true)
  })

  it('TC133-09: 候補があっても Enter / 1 / 2 / 3 は従来通り (3 は問題段) で、つづきからは C (大文字) のみ', () => {
    const { scene, rec } = makeScene()
    scene.setContinueAvailable(true)

    // Enter はつづきからではなくシングルの選択段を開く。
    fire('Enter')
    expect(scene.getStage()).toBe('setup')
    expect(scene.getPendingKind()).toBe('single')
    expect(rec.continued).toBe(0)
    fire('Escape')
    expect(scene.getStage()).toBe('main')

    fire('1')
    expect(scene.getStage()).toBe('setup')
    expect(scene.getPendingKind()).toBe('single')
    expect(rec.continued).toBe(0)
    fire('Escape')

    fire('2')
    expect(scene.getStage()).toBe('setup')
    expect(scene.getPendingKind()).toBe('battle')
    expect(rec.continued).toBe(0)
    fire('Escape')

    fire('3')
    expect(scene.getStage()).toBe('problem')
    expect(rec.selected).toEqual([])
    expect(rec.continued).toBe(0)
    fire('Escape')
    expect(scene.getStage()).toBe('main')

    // 大文字 C でも selectContinue として発火する。
    fire('C')
    expect(rec.continued).toBe(1)
    expect(rec.started).toEqual([])
  })

  it("TC133-12: 候補行は専用 action 'continue' で構築され、onTap が無くてもタップは再開経路だけを発火する", () => {
    const { scene, rec } = makeScene()
    scene.setContinueAvailable(true)
    const internals = scene as unknown as {
      continueEntry: { action: TitleAction; onTap?: () => void } | null
    }
    // 専用 action で構築され、'single' ではないこと、経路が onTap に
    // 依存していないことを固定する (リファクタで onTap 代入が落ちても
    // 新規開始へ流れないためのピン留め)。
    expect(internals.continueEntry?.action).toBe('continue')
    internals.continueEntry!.onTap = undefined
    tap(scene, 'つづきから')
    expect(rec.continued).toBe(1)
    expect(rec.selected).toEqual([])
    expect(rec.selected).not.toContain('single')
    expect(rec.started).toEqual([])
    expect(scene.getStage()).toBe('main')
  })

  it('TC133-11: 候補行の hitArea は隣接行と重ならず、既存行の配置も変わらない (landscape / portrait)', () => {
    const { scene } = makeScene()
    scene.setContinueAvailable(true)

    // 行の当たり判定の全体 y 範囲 [上端, 下端) を返す。
    const rangeOf = (label: string): [number, number] => {
      const internals = scene as unknown as {
        entries: { label: string; centerY: number; hitArea: Rectangle }[]
        setupEntries: { label: string; centerY: number; hitArea: Rectangle }[]
        continueEntry: {
          label: string
          centerY: number
          hitArea: Rectangle
        } | null
      }
      const all = [
        ...internals.entries,
        ...internals.setupEntries,
        ...(internals.continueEntry ? [internals.continueEntry] : []),
      ]
      const e = all.find(x => x.label === label)
      if (!e) throw new Error(`「${label}」の hitArea が未設定`)
      return [
        e.centerY + e.hitArea.y,
        e.centerY + e.hitArea.y + e.hitArea.height,
      ]
    }
    const labels = ['つづきから', 'シングル', 'バトル', '問題', '設定']

    // landscape: 候補 [-3,57)、シングル [57,117) — 接するが重ならない。
    expect(rangeOf('つづきから')).toEqual([-3, 57])
    expect(rangeOf('シングル')).toEqual([57, 117])
    const landRanges = labels.map(rangeOf)
    for (let i = 1; i < landRanges.length; i++) {
      expect(landRanges[i][0]).toBeGreaterThanOrEqual(landRanges[i - 1][1])
    }

    // portrait: 行ピッチ 62 でも同じ規則 (候補 [32,94)、シングル [94,156))。
    scene.applyLayout(420, 740)
    expect(rangeOf('つづきから')).toEqual([32, 94])
    expect(rangeOf('シングル')).toEqual([94, 156])
    const portRanges = labels.map(rangeOf)
    for (let i = 1; i < portRanges.length; i++) {
      expect(portRanges[i][0]).toBeGreaterThanOrEqual(portRanges[i - 1][1])
    }
  })
})

/**
 * タイトル再構成の追加観点 (T112, Issue #112 / #113)。
 *
 * 既存の describe 群が ja ラベル・配置・Esc 無動作・hover tint・つづきから
 * 規則 (T133 / TC133)・選択マトリクスを固定済みのため、ここでは重複を
 * 避けて以下だけを固定する:
 * - ヒーロービーカー廃止の静的ガード (T112-02)
 * - メニュー言語セット (ラベル定数 / en 構築 / 構築後切替の無効) (T112-06/07/09)
 * - 「終了」がどの経路からも発火しないキーボード総当たり (T112-11)
 * - en でのつづきから行の配置不変 (T112-12)
 * - en でのアクション発火と選択段 (選択段もローカライズされる、Issue #203) (T112-14/15/16)
 * - テクスチャ全 null 時のフォールバック構造と操作 (T112-22/23)
 *
 * 言語は構築時に getLanguage() で確定する (ライブ切替は無い) ため、
 * 言語系のテストは localStorage を構築前に seed する。
 */
const titleSceneSource = import.meta.glob<string>('./TitleScene.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
})['./TitleScene.ts']

describe('TitleScene の再構成追加観点 (T112, Issue #112/#113)', () => {
  interface EntryShape {
    action: TitleAction
    label: string
    node: import('pixi.js').Container
    sprite: import('pixi.js').Sprite | null
    hitArea: Rectangle
    centerY: number
  }
  interface Internals {
    entries: EntryShape[]
    setupEntries: EntryShape[]
    continueEntry: EntryShape | null
    bgSprite: unknown
    logoSprite: unknown
    grade: unknown
    language: string
  }
  const internals = (s: TitleScene): Internals => s as unknown as Internals

  const scenes: TitleScene[] = []
  const unsubs: (() => void)[] = []
  let keyboard: KeyboardManager

  beforeEach(() => {
    localStorage.clear()
    keyboard = new KeyboardManager()
    keyboard.attach(window)
  })

  afterEach(() => {
    for (const u of unsubs.splice(0)) u()
    keyboard.detach()
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
    localStorage.clear()
  })

  interface Recorder {
    selected: TitleAction[]
    started: { kind: string; mode: string; difficulty: string }[]
    continued: number
  }

  function makeScene(opts: { attach?: boolean } = {}): {
    scene: TitleScene
    rec: Recorder
  } {
    const rec: Recorder = { selected: [], started: [], continued: 0 }
    const scene = new TitleScene(
      action => rec.selected.push(action),
      null,
      (kind, selection) =>
        rec.started.push({
          kind,
          mode: selection.mode,
          difficulty: selection.difficulty,
        }),
      () => {
        rec.continued++
      }
    )
    scenes.push(scene)
    if (opts.attach) unsubs.push(scene.attachInputs(keyboard))
    return { scene, rec }
  }

  function entryOf(scene: TitleScene, label: string): EntryShape {
    const t = internals(scene)
    const all = [
      ...t.entries,
      ...t.setupEntries,
      ...(t.continueEntry ? [t.continueEntry] : []),
    ]
    const e = all.find(x => x.label === label)
    if (!e) throw new Error(`メニュー行「${label}」が見つからない`)
    return e
  }

  function tap(scene: TitleScene, label: string): void {
    entryOf(scene, label).node.emit('pointertap', {} as FederatedPointerEvent)
  }

  function fire(key: string): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    )
  }

  it('T112-02: 内部に hero / heroMask / bubbles は無く、TitleScene.ts は getBeakerTexture も hero も参照しない', () => {
    const { scene } = makeScene()
    const t = internals(scene) as unknown as Record<string, unknown>
    expect(t).not.toHaveProperty('hero')
    expect(t).not.toHaveProperty('heroMask')
    expect(t).not.toHaveProperty('bubbles')
    // 静的ガード (対象は TitleScene.ts のみ): ヒーロービーカーの
    // テクスチャ取得と hero という語そのものが残っていない。
    expect(titleSceneSource).not.toContain('getBeakerTexture')
    expect(titleSceneSource.toLowerCase()).not.toContain('hero')
  })

  it('T112-06: TITLE_MENU_LABELS は ja / en の 2 セットを正確に持つ', () => {
    expect(TITLE_MENU_LABELS.ja).toEqual({
      continue: 'つづきから',
      single: 'シングル',
      battle: 'バトル',
      problem: '問題',
      options: '設定',
      howto: 'あそびかた',
    })
    expect(TITLE_MENU_LABELS.en).toEqual({
      continue: 'CONTINUE',
      single: 'SINGLE',
      battle: 'BATTLE',
      problem: 'CHALLENGE',
      options: 'SETTINGS',
      howto: 'HOW TO PLAY',
    })
  })

  it('T112-07: en 構築では英語ラベルになり、ja 明示 / 未設定では日本語。順序と centerY は言語不変', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const en = makeScene().scene
    expect(internals(en).language).toBe('en')
    expect(internals(en).entries.map(e => e.label)).toEqual([
      'SINGLE',
      'BATTLE',
      'CHALLENGE',
      'SETTINGS',
    ])
    expect(internals(en).continueEntry?.label).toBe('CONTINUE')
    expect(internals(en).entries.map(e => e.centerY)).toEqual([
      87, 147, 207, 267,
    ])

    localStorage.setItem('amanuma:lang', 'ja')
    const ja = makeScene().scene
    expect(internals(ja).entries.map(e => e.label)).toEqual([
      'シングル',
      'バトル',
      '問題',
      '設定',
    ])
    expect(internals(ja).continueEntry?.label).toBe('つづきから')
    expect(internals(ja).entries.map(e => e.centerY)).toEqual([
      87, 147, 207, 267,
    ])

    localStorage.removeItem('amanuma:lang')
    const unset = makeScene().scene
    expect(internals(unset).language).toBe('ja')
    expect(internals(unset).entries.map(e => e.label)).toEqual([
      'シングル',
      'バトル',
      '問題',
      '設定',
    ])
  })

  it('T112-09: 構築後の setLanguage は既存シーンに影響せず、新規構築したシーンだけが追随する', () => {
    const { scene } = makeScene()
    expect(internals(scene).language).toBe('ja')
    setLanguage('en')
    // 既存シーンの言語・ラベルは構築時のまま (ライブ切替は無い)。
    expect(internals(scene).language).toBe('ja')
    expect(internals(scene).entries.map(e => e.label)).toEqual([
      'シングル',
      'バトル',
      '問題',
      '設定',
    ])
    const fresh = makeScene().scene
    expect(internals(fresh).language).toBe('en')
    expect(internals(fresh).entries.map(e => e.label)).toEqual([
      'SINGLE',
      'BATTLE',
      'CHALLENGE',
      'SETTINGS',
    ])
  })

  it('T183-01: refreshLanguage で同一セッション内でもメニュー画像セット (ラベル) が新しい言語へ切り替わる (Issue #183)', () => {
    const { scene } = makeScene()
    expect(internals(scene).language).toBe('ja')

    // 設定画面で言語を切り替えた相当: 保存だけでは既存シーンは
    // 変わらず (T112-09)、タイトルへ戻る際の refreshLanguage で反映される。
    setLanguage('en')
    scene.refreshLanguage()
    expect(internals(scene).language).toBe('en')
    expect(internals(scene).entries.map(e => e.label)).toEqual([
      'SINGLE',
      'BATTLE',
      'CHALLENGE',
      'SETTINGS',
    ])
    expect(internals(scene).continueEntry?.label).toBe('CONTINUE')
    // 順序と centerY は言語で変わらない。
    expect(internals(scene).entries.map(e => e.centerY)).toEqual([
      87, 147, 207, 267,
    ])

    // 戻すこともでき、変わっていない場合の再呼び出しは no-op。
    setLanguage('ja')
    scene.refreshLanguage()
    scene.refreshLanguage()
    expect(internals(scene).language).toBe('ja')
    expect(internals(scene).entries.map(e => e.label)).toEqual([
      'シングル',
      'バトル',
      '問題',
      '設定',
    ])
    expect(internals(scene).continueEntry?.label).toBe('つづきから')
  })

  it('T183-02: refreshLanguage は言語が変わっていなければ厳密な no-op (テクスチャ参照・表示幅・ラベル・child 数が不変) (Issue #183)', () => {
    const { scene } = makeScene()
    const t = internals(scene)
    const imageEntries = [
      ...t.entries,
      ...(t.continueEntry ? [t.continueEntry] : []),
    ]
    const snapshot = () => ({
      textures: imageEntries.map(e => e.sprite!.texture),
      visibles: imageEntries.map(e => e.sprite!.visible),
      displayWidths: imageEntries.map(
        e => (e as unknown as { displayWidth: number }).displayWidth
      ),
      labels: imageEntries.map(e => e.label),
      childCount: scene.children.length,
    })
    const before = snapshot()

    // 保存値も構築時と同じ 'ja' のまま再呼び出しする。
    scene.refreshLanguage()
    scene.refreshLanguage()

    const after = snapshot()
    // テクスチャは参照同一性まで含めて不変 (差し替えが走っていない)。
    for (let i = 0; i < before.textures.length; i++) {
      expect(after.textures[i]).toBe(before.textures[i])
      expect(after.visibles[i]).toBe(before.visibles[i])
    }
    expect(after.displayWidths).toEqual(before.displayWidths)
    expect(after.labels).toEqual(before.labels)
    expect(after.childCount).toBe(before.childCount)
    expect(internals(scene).language).toBe('ja')
  })

  it('T183-03: refreshLanguage は段・選択・開始待ち種別を保持し、選択段のテキスト行も新しい言語で描き直される (往復も含む)。つづきから行が無効でも例外なし (Issue #183 / #203)', () => {
    const { scene } = makeScene()
    // つづきから行が無効 (セーブ無し) の状態でメイン段から差し替える。
    expect(scene.getContinueAvailable()).toBe(false)
    setLanguage('en')
    expect(() => scene.refreshLanguage()).not.toThrow()
    setLanguage('ja')
    scene.refreshLanguage()

    // 選択段へ進み、モードを循環させた状態で差し替える。
    tap(scene, 'シングル')
    tap(scene, 'モード：タイムアタック')
    expect(scene.getStage()).toBe('setup')
    expect(scene.getSelection()).toEqual({
      mode: 'scoreAttack',
      difficulty: 'easy',
    })
    setLanguage('en')
    scene.refreshLanguage()

    expect(internals(scene).language).toBe('en')
    // 段・選択・開始待ち種別は差し替えで動かない。
    expect(scene.getStage()).toBe('setup')
    expect(scene.getPendingKind()).toBe('single')
    expect(scene.getSelection()).toEqual({
      mode: 'scoreAttack',
      difficulty: 'easy',
    })
    // 選択段のテキスト行も新しい言語 (en) で描き直される (Issue #203)。
    expect(internals(scene).setupEntries.map(e => e.label)).toEqual([
      'MODE: SCORE ATTACK',
      'DIFFICULTY: EASY',
      'START',
      'BACK',
    ])
    expect(
      internals(scene).setupEntries.map(
        e => (e as unknown as { text: Text | null }).text?.text
      )
    ).toEqual(['MODE: SCORE ATTACK', 'DIFFICULTY: EASY', 'START', 'BACK'])

    // 往復: ja へ戻すと選択段の行も日本語へ戻る (選択は保持されたまま)。
    setLanguage('ja')
    scene.refreshLanguage()
    expect(internals(scene).language).toBe('ja')
    expect(scene.getStage()).toBe('setup')
    expect(scene.getSelection()).toEqual({
      mode: 'scoreAttack',
      difficulty: 'easy',
    })
    expect(internals(scene).setupEntries.map(e => e.label)).toEqual([
      'モード：スコアアタック',
      '難易度：やさしい',
      'はじめる',
      'もどる',
    ])
    expect(
      internals(scene).setupEntries.map(
        e => (e as unknown as { text: Text | null }).text?.text
      )
    ).toEqual([
      'モード：スコアアタック',
      '難易度：やさしい',
      'はじめる',
      'もどる',
    ])
  })

  it('T183-04: en 構築後に保存値が不正値へ壊れると、refreshLanguage は ja セットへ倒れる (Issue #183)', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const { scene } = makeScene()
    expect(internals(scene).language).toBe('en')
    expect(internals(scene).entries.map(e => e.label)).toEqual([
      'SINGLE',
      'BATTLE',
      'CHALLENGE',
      'SETTINGS',
    ])

    // 保存値が外部要因で不正値に壊れた状態でタイトルへ戻る相当。
    localStorage.setItem('amanuma:lang', 'fr')
    scene.refreshLanguage()

    expect(internals(scene).language).toBe('ja')
    expect(internals(scene).entries.map(e => e.label)).toEqual([
      'シングル',
      'バトル',
      '問題',
      '設定',
    ])
    expect(internals(scene).continueEntry?.label).toBe('つづきから')
  })

  it('T112-11: キーボード総当たりでも「終了」は発火せず、つづきからは c/C のみ、最後の Escape でメイン段のまま', () => {
    const { scene, rec } = makeScene({ attach: true })
    const keys = [
      '1',
      '2',
      '3',
      'c',
      'C',
      'Enter',
      ' ',
      'Escape',
      '4',
      'a',
      'x',
      'Delete',
    ]
    const sweep = (): void => {
      for (const key of keys) {
        const continuedBefore = rec.continued
        fire(key)
        // つづきからは c / C のときだけ発火する。
        if (key === 'c' || key === 'C') {
          if (scene.getContinueAvailable()) {
            expect(rec.continued).toBe(continuedBefore + 1)
          } else {
            expect(rec.continued).toBe(continuedBefore)
          }
        } else {
          expect(rec.continued).toBe(continuedBefore)
        }
        // 選択段 / 問題段へ進んだキーは Escape でメイン段へ戻してから次へ。
        if (scene.getStage() !== 'main') {
          fire('Escape')
          expect(scene.getStage()).toBe('main')
        }
      }
    }

    // 候補なし: c / C でも何も起きない。
    sweep()
    expect(rec.continued).toBe(0)
    for (const a of rec.selected) {
      expect(['single', 'battle', 'options']).toContain(a)
    }

    // 候補あり: c / C だけが onContinue を発火する。
    scene.setContinueAvailable(true)
    sweep()
    expect(rec.continued).toBe(2)
    for (const a of rec.selected) {
      expect(['single', 'battle', 'options']).toContain(a)
    }

    // 最後に Escape: メイン段のままで、それ自体はコールバックを発火しない。
    const snapshot = {
      selected: rec.selected.length,
      started: rec.started.length,
      continued: rec.continued,
    }
    fire('Escape')
    expect(scene.getStage()).toBe('main')
    expect(rec.selected.length).toBe(snapshot.selected)
    expect(rec.started.length).toBe(snapshot.started)
    expect(rec.continued).toBe(snapshot.continued)
  })

  it('T112-12 (en): つづきからの表示切替で既存行の配置は変わらず、行は先頭の 1 行上に来る (landscape / portrait)', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const { scene } = makeScene()
    const t = internals(scene)
    const snapshot = () =>
      t.entries.map(e => ({
        centerY: e.centerY,
        x: e.node.x,
        y: e.node.y,
      }))
    const before = snapshot()

    scene.setContinueAvailable(true)
    const cont = t.continueEntry
    if (!cont) throw new Error('つづきから行が無い')
    expect(cont.node.visible).toBe(true)
    expect(cont.label).toBe('CONTINUE')
    const layout = titleLayout(800, 650)
    expect(cont.centerY).toBe(layout.menuStartY - layout.menuLineHeight)
    expect(cont.centerY).toBe(27)
    expect(snapshot()).toEqual(before)

    scene.setContinueAvailable(false)
    expect(cont.node.visible).toBe(false)
    expect(snapshot()).toEqual(before)

    // portrait でも同じ規則 (先頭 125 − ピッチ 62 = 63)。
    scene.setContinueAvailable(true)
    scene.applyLayout(420, 740)
    expect(cont.centerY).toBe(63)
  })

  it('T112-14 (en): タップ経路 — SETTINGS は即発火、SINGLE/BATTLE は選択段経由、CONTINUE は専用経路', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const { scene, rec } = makeScene()

    tap(scene, 'SETTINGS')
    expect(rec.selected).toEqual(['options'])
    expect(scene.getStage()).toBe('main')

    tap(scene, 'SINGLE')
    expect(rec.selected).toEqual(['options']) // 増えない
    expect(rec.started).toEqual([])
    expect(scene.getStage()).toBe('setup')
    expect(scene.getPendingKind()).toBe('single')
    tap(scene, 'START')
    expect(rec.started).toEqual([
      { kind: 'single', mode: 'timeAttack', difficulty: 'easy' },
    ])
    expect(scene.getStage()).toBe('main')

    tap(scene, 'BATTLE')
    expect(scene.getStage()).toBe('setup')
    expect(scene.getPendingKind()).toBe('battle')
    tap(scene, 'START')
    expect(rec.started).toEqual([
      { kind: 'single', mode: 'timeAttack', difficulty: 'easy' },
      { kind: 'battle', mode: 'timeAttack', difficulty: 'easy' },
    ])

    scene.setContinueAvailable(true)
    tap(scene, 'CONTINUE')
    expect(rec.continued).toBe(1)
    expect(rec.selected).toEqual(['options'])
    expect(rec.started).toHaveLength(2)
  })

  it('T112-15 (en): キー経路 — 1/2 は選択段、3 は問題段、4 は設定、C はつづきから。選択段では 1/2 が循環し Enter で開始、Escape で戻る', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const { scene, rec } = makeScene({ attach: true })
    scene.setContinueAvailable(true)

    fire('1')
    expect(scene.getStage()).toBe('setup')
    expect(scene.getPendingKind()).toBe('single')
    fire('1') // モード循環
    expect(scene.getSelection().mode).toBe('scoreAttack')
    fire('2') // 難易度循環
    expect(scene.getSelection().difficulty).toBe('normal')
    fire('Enter')
    expect(rec.started).toEqual([
      { kind: 'single', mode: 'scoreAttack', difficulty: 'normal' },
    ])
    expect(scene.getStage()).toBe('main')

    fire('2')
    expect(scene.getStage()).toBe('setup')
    expect(scene.getPendingKind()).toBe('battle')
    fire('Escape')
    expect(scene.getStage()).toBe('main')
    expect(rec.started).toHaveLength(1)

    fire('3')
    expect(scene.getStage()).toBe('problem')
    expect(rec.selected).toEqual([])
    fire('Escape')
    expect(scene.getStage()).toBe('main')

    fire('4')
    expect(rec.selected).toEqual(['options'])

    fire('C')
    expect(rec.continued).toBe(1)
  })

  it('QA319-03 (en): CHALLENGE 行のタップで問題段へ進み、開始も選択コールバックも発火しない (Issue #319: 表示ラベルは CHALLENGE に変わっても内部 action は "problem" のまま。キー経路の T112-15 と対になるタップ経路の固定)', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const { scene, rec } = makeScene()
    const entry = internals(scene).entries.find(e => e.label === 'CHALLENGE')
    expect(entry).toBeDefined()
    expect(entry!.action).toBe('problem')
    tap(scene, 'CHALLENGE')
    expect(scene.getStage()).toBe('problem')
    expect(rec.selected).toEqual([])
    expect(rec.started).toEqual([])
  })

  it('T112-16 (en): 選択段のラベルはローカライズされ、循環も表示中の言語で更新される (Issue #203)', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const { scene } = makeScene()
    tap(scene, 'SINGLE')
    expect(scene.getStage()).toBe('setup')
    const labels = () => internals(scene).setupEntries.map(e => e.label)
    expect(labels()).toEqual([
      'MODE: TIME ATTACK',
      'DIFFICULTY: EASY',
      'START',
      'BACK',
    ])
    tap(scene, 'MODE: TIME ATTACK')
    expect(labels()[0]).toBe('MODE: SCORE ATTACK')
    tap(scene, 'DIFFICULTY: EASY')
    expect(labels()[1]).toBe('DIFFICULTY: NORMAL')
  })

  it('T203-01: 保存済み en で構築すると選択段も英語で描かれる (保存言語での構築経路も固定する) (Issue #203)', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const { scene } = makeScene()
    tap(scene, 'SINGLE')
    expect(scene.getStage()).toBe('setup')
    expect(internals(scene).setupEntries.map(e => e.label)).toEqual([
      'MODE: TIME ATTACK',
      'DIFFICULTY: EASY',
      'START',
      'BACK',
    ])
    expect(
      internals(scene).setupEntries.map(
        e => (e as unknown as { text: Text | null }).text?.text
      )
    ).toEqual(['MODE: TIME ATTACK', 'DIFFICULTY: EASY', 'START', 'BACK'])
  })

  it('T203-02: en の選択段でモード / 難易度を循環させると英語ラベルで更新される (Issue #203)', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const { scene } = makeScene()
    tap(scene, 'SINGLE')
    const labels = () => internals(scene).setupEntries.map(e => e.label)
    tap(scene, 'MODE: TIME ATTACK')
    expect(labels()[0]).toBe('MODE: SCORE ATTACK')
    tap(scene, 'DIFFICULTY: EASY')
    expect(labels()[1]).toBe('DIFFICULTY: NORMAL')
    tap(scene, 'DIFFICULTY: NORMAL')
    expect(labels()[1]).toBe('DIFFICULTY: HARD')
  })

  it('T203-03: en で構築しても GAME_MODE_LABELS / GAME_DIFFICULTY_LABELS の定数は ja 由来のまま (Issue #203)', () => {
    localStorage.setItem('amanuma:lang', 'en')
    makeScene()
    expect(GAME_MODE_LABELS.timeAttack).toBe('タイムアタック')
    expect(GAME_DIFFICULTY_LABELS.hard).toBe('むずかしい')
  })

  it('T112-22: テクスチャ全 null では背景 / ロゴ / グレードは無く、画像行は空スプライト (不可視) でもノードと判定は成立する', () => {
    const { scene } = makeScene()
    const t = internals(scene)
    expect(t.bgSprite).toBeNull()
    expect(t.grade).toBeNull()
    expect(t.logoSprite).toBeNull()

    const menuEntries = [
      ...t.entries,
      ...(t.continueEntry ? [t.continueEntry] : []),
    ]
    expect(menuEntries).toHaveLength(5)
    for (const e of menuEntries) {
      expect(e.sprite).not.toBeNull()
      expect(e.sprite!.texture).toBe(Texture.EMPTY)
      expect(e.sprite!.visible).toBe(false)
      expect(e.hitArea).toEqual(new Rectangle(-320, -30, 320, 60))
    }
    // メイン段の常設行はメイン段で見えている。つづきから行は候補が
    // 有効化されるまで隠れている (Issue #133 の規則)。
    for (const e of t.entries) expect(e.node.visible).toBe(true)
    expect(t.continueEntry?.node.visible).toBe(false)
    scene.setContinueAvailable(true)
    expect(t.continueEntry?.node.visible).toBe(true)

    // child の内訳: 下線 1 + メイン段 4 + 選択段 4 + 問題段 1 +
    // 問題段の人数行 2 (Issue #223) + つづきから 1 +
    // BEST 読み出し 1 (Issue #45) + あそびかた行 1 (Issue #365) = 15。
    expect(scene.children.length).toBe(15)
  })

  it('T112-23: テクスチャ全 null でもタップ / hover / update が全経路で成立する', () => {
    const { scene, rec } = makeScene()
    tap(scene, '設定')
    expect(rec.selected).toEqual(['options'])

    tap(scene, 'シングル')
    expect(scene.getStage()).toBe('setup')
    tap(scene, 'はじめる')
    expect(rec.started).toEqual([
      { kind: 'single', mode: 'timeAttack', difficulty: 'easy' },
    ])

    scene.setContinueAvailable(true)
    tap(scene, 'つづきから')
    expect(rec.continued).toBe(1)

    const options = entryOf(scene, '設定')
    expect(() => {
      options.node.emit('pointerover', {} as FederatedPointerEvent)
      scene.update(16)
      options.node.emit('pointerout', {} as FederatedPointerEvent)
      scene.update(16)
    }).not.toThrow()
  })
})

/**
 * 問題段 (問題行) の追加観点 (P187, Issue #187)。
 *
 * 設計訂正後の形を固定する:
 * - メイン段の「問題」行 (3 行目) のタップで問題段へ進み、開始も
 *   onSelect も発火しない (開始は DOM フォーム側、P187-T-01)。
 * - onStageChange が openProblem / openSetup / showMain の各遷移で
 *   ちょうど 1 回ずつ発火すること (main.ts の syncProblemPanelMode が
 *   パネル表示を追随できる根拠、P187-T-02)。
 * - メイン段の番号キーは行順: '3' = 問題段、'4' = 設定 (P187-T-03)。
 * - 問題段からは Esc / 「もどる」でメイン段へ戻り、選択段は 4 行で
 *   種類行を持たない (P187-T-04)。
 */
describe('TitleScene の問題段 (P187, Issue #187)', () => {
  let keyboard: KeyboardManager
  const scenes: TitleScene[] = []
  const unsubs: (() => void)[] = []

  beforeEach(() => {
    keyboard = new KeyboardManager()
    keyboard.attach(window)
  })

  afterEach(() => {
    for (const u of unsubs.splice(0)) u()
    keyboard.detach()
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
    setLanguage('ja')
  })

  function makeScene(): {
    scene: TitleScene
    selected: TitleAction[]
    stageChanges: number[]
  } {
    const selected: TitleAction[] = []
    const stageChanges: number[] = []
    const scene = new TitleScene(
      action => selected.push(action),
      null,
      null,
      null,
      () => stageChanges.push(1)
    )
    scenes.push(scene)
    return { scene, selected, stageChanges }
  }

  function attach(scene: TitleScene): void {
    unsubs.push(scene.attachInputs(keyboard))
  }

  function fire(key: string): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    )
  }

  interface EntryShape {
    label: string
    node: import('pixi.js').Container
    text: Text | null
  }
  function allEntries(scene: TitleScene): EntryShape[] {
    const internals = scene as unknown as {
      entries: EntryShape[]
      setupEntries: EntryShape[]
      problemEntries: EntryShape[]
    }
    return [
      ...internals.entries,
      ...internals.setupEntries,
      ...internals.problemEntries,
    ]
  }
  function setupLabels(scene: TitleScene): string[] {
    const internals = scene as unknown as { setupEntries: EntryShape[] }
    return internals.setupEntries.map(e => e.label)
  }
  function tap(scene: TitleScene, label: string): void {
    const e = allEntries(scene).find(x => x.label === label)
    if (!e) throw new Error(`メニュー行「${label}」が見つからない`)
    e.node.emit('pointertap', {} as FederatedPointerEvent)
  }

  it('P187-T-01: 「問題」行はメイン段の 3 行目にあり、タップで問題段へ進むだけで開始も onSelect も発火しない', () => {
    const { scene, selected } = makeScene()
    const internals = scene as unknown as {
      entries: EntryShape[]
      problemEntries: EntryShape[]
    }
    expect(internals.entries.map(e => e.label)).toEqual([
      'シングル',
      'バトル',
      '問題',
      '設定',
    ])
    tap(scene, '問題')
    expect(scene.getStage()).toBe('problem')
    expect(selected).toEqual([])
    // 問題段で見えるのは「もどる」行だけ (フォーム本体は DOM パネル)。
    expect(internals.problemEntries.map(e => e.label)).toEqual(['もどる'])
    for (const e of internals.problemEntries) expect(e.node.visible).toBe(true)
    for (const e of internals.entries) expect(e.node.visible).toBe(false)
    // 問題段を開いてもラン設定は変わらない。
    expect(scene.getSelection()).toEqual({
      mode: 'timeAttack',
      difficulty: 'easy',
    })
  })

  it('P187-T-02: onStageChange は問題段を開く / 選択段を開く / メイン段へ戻るたびにちょうど 1 回発火する', () => {
    const { scene, stageChanges } = makeScene()
    expect(stageChanges).toHaveLength(0)

    tap(scene, '問題') // openProblem
    expect(stageChanges).toHaveLength(1)

    tap(scene, 'もどる') // showMain (問題段の行)
    expect(scene.getStage()).toBe('main')
    expect(stageChanges).toHaveLength(2)

    tap(scene, 'バトル') // openSetup
    expect(stageChanges).toHaveLength(3)

    tap(scene, 'もどる') // showMain (選択段の行)
    expect(scene.getStage()).toBe('main')
    expect(stageChanges).toHaveLength(4)
  })

  it("P187-T-03: メイン段のキー '3' は問題段へ進み (options は発火しない)、'4' が options を発火する", () => {
    const { scene, selected, stageChanges } = makeScene()
    attach(scene)
    fire('3')
    expect(scene.getStage()).toBe('problem')
    expect(selected).toEqual([])
    expect(stageChanges).toHaveLength(1)
    fire('Escape')
    expect(scene.getStage()).toBe('main')
    fire('4')
    expect(selected).toEqual(['options'])
    expect(scene.getStage()).toBe('main')
  })

  it('P187-T-04: 問題段では Esc / 「もどる」でメイン段へ戻り、選択段は 4 行で種類行を持たない', () => {
    const { scene } = makeScene()
    attach(scene)
    fire('3')
    expect(scene.getStage()).toBe('problem')
    fire('Escape')
    expect(scene.getStage()).toBe('main')

    tap(scene, '問題')
    tap(scene, 'もどる')
    expect(scene.getStage()).toBe('main')

    tap(scene, 'シングル')
    expect(scene.getStage()).toBe('setup')
    expect(setupLabels(scene)).toEqual([
      'モード：タイムアタック',
      '難易度：やさしい',
      'はじめる',
      'もどる',
    ])
  })

  it('P187-T-05: 段ごとの表示行は排他 — 問題段では問題段の行だけ、Esc で戻るとメイン段の行だけが見える', () => {
    const { scene } = makeScene()
    attach(scene)
    const vis = (): {
      main: boolean[]
      setup: boolean[]
      problem: boolean[]
    } => {
      const t = scene as unknown as {
        entries: EntryShape[]
        setupEntries: EntryShape[]
        problemEntries: EntryShape[]
      }
      return {
        main: t.entries.map(e => e.node.visible),
        setup: t.setupEntries.map(e => e.node.visible),
        problem: t.problemEntries.map(e => e.node.visible),
      }
    }
    // メイン段: メイン段の行だけ。
    expect(vis()).toEqual({
      main: [true, true, true, true],
      setup: [false, false, false, false],
      problem: [false],
    })
    // 選択段: 選択段の行だけ (問題フォームは選択段では出ない根拠)。
    tap(scene, 'シングル')
    expect(vis()).toEqual({
      main: [false, false, false, false],
      setup: [true, true, true, true],
      problem: [false],
    })
    tap(scene, 'もどる')
    // 問題段: 「もどる」行だけ (フォーム本体は DOM パネル側)。
    tap(scene, '問題')
    expect(vis()).toEqual({
      main: [false, false, false, false],
      setup: [false, false, false, false],
      problem: [true],
    })
    // Esc で戻るとメイン段の行だけに戻る (パネルも同期で隠れる前提)。
    fire('Escape')
    expect(scene.getStage()).toBe('main')
    expect(vis()).toEqual({
      main: [true, true, true, true],
      setup: [false, false, false, false],
      problem: [false],
    })
  })

  it("P187-T-06: 問題段 players フェーズでは '4' / Enter は無効で '1' は人数選択として form フェーズへ進み、選択段では '3' / '4' は無効 (Issue #223)", () => {
    const { scene, selected, stageChanges } = makeScene()
    attach(scene)
    fire('3')
    expect(scene.getStage()).toBe('problem')
    expect(scene.getProblemPhase()).toBe('players')
    expect(stageChanges).toHaveLength(1)
    for (const key of ['4', 'Enter']) fire(key)
    expect(scene.getStage()).toBe('problem')
    expect(scene.getProblemPhase()).toBe('players')
    expect(selected).toEqual([])
    expect(stageChanges).toHaveLength(1)
    // '1' は人数 (シングル) の選択として form フェーズへ進む。
    fire('1')
    expect(scene.getStage()).toBe('problem')
    expect(scene.getProblemPhase()).toBe('form')
    expect(scene.getProblemPlayers()).toBe('single')
    expect(selected).toEqual([])
    expect(stageChanges).toHaveLength(2)
    // form フェーズの Esc は人数を選び直す players フェーズへ戻る。
    fire('Escape')
    expect(scene.getStage()).toBe('problem')
    expect(scene.getProblemPhase()).toBe('players')

    fire('Escape')
    fire('1') // 選択段 (シングル) へ
    expect(scene.getStage()).toBe('setup')
    const changesAtSetup = stageChanges.length
    fire('3') // 選択段に種類行は無い: 問題段へも設定へも行かない。
    fire('4')
    expect(scene.getStage()).toBe('setup')
    expect(scene.getSelection()).toEqual({
      mode: 'timeAttack',
      difficulty: 'easy',
    })
    expect(selected).toEqual([])
    expect(stageChanges).toHaveLength(changesAtSetup)
  })

  it('P187-T-07: 問題段の「もどる」行は Issue #224 で左上の独立要素 (ロゴの下、titleBackPosition) に追随し、判定帯は両向きとも BACK_BUTTON_ROW_HEIGHT_PX=46・y −23 (Issue #228)', () => {
    const { scene } = makeScene()
    const t = scene as unknown as {
      problemEntries: (EntryShape & {
        centerY: number
        hitArea: { y: number; height: number }
      })[]
    }
    expect(t.problemEntries).toHaveLength(1)
    expect(t.problemEntries[0].centerY).toBeCloseTo(-236.129, 3)
    expect(t.problemEntries[0].node.y).toBeCloseTo(-236.129, 3)
    expect(t.problemEntries[0].node.x).toBe(-392)
    expect(t.problemEntries[0].hitArea.height).toBe(BACK_BUTTON_ROW_HEIGHT_PX)
    expect(t.problemEntries[0].hitArea.height).toBe(46)
    expect(t.problemEntries[0].hitArea.y).toBe(-23)

    scene.applyLayout(420, 740)
    expect(t.problemEntries[0].centerY).toBeCloseTo(-293.548, 3)
    expect(t.problemEntries[0].node.y).toBeCloseTo(-293.548, 3)
    expect(t.problemEntries[0].node.x).toBe(-202)
    expect(t.problemEntries[0].hitArea.height).toBe(BACK_BUTTON_ROW_HEIGHT_PX)
    expect(t.problemEntries[0].hitArea.y).toBe(-23)

    scene.applyLayout(800, 650)
    expect(t.problemEntries[0].centerY).toBeCloseTo(-236.129, 3)
    expect(t.problemEntries[0].node.y).toBeCloseTo(-236.129, 3)
  })

  it('P187-T-08: 「つづきから」を含むメイン段 5 行のタップ判定は両向きともシーン実体でもビュー内に収まる', () => {
    const { scene } = makeScene()
    type Row = EntryShape & {
      centerY: number
      hitArea: { y: number; height: number }
    }
    const rowsOf = (): Row[] => {
      const t = scene as unknown as {
        entries: Row[]
        continueEntry: Row | null
      }
      if (!t.continueEntry) throw new Error('「つづきから」行が見つからない')
      return [...t.entries, t.continueEntry]
    }
    // landscape (800×650): 半高 325。
    for (const e of rowsOf()) {
      expect(e.centerY + e.hitArea.y).toBeGreaterThanOrEqual(-325)
      expect(e.centerY + e.hitArea.y + e.hitArea.height).toBeLessThanOrEqual(
        325
      )
    }
    // portrait (420×740): 半高 370。
    scene.applyLayout(420, 740)
    for (const e of rowsOf()) {
      expect(e.centerY + e.hitArea.y).toBeGreaterThanOrEqual(-370)
      expect(e.centerY + e.hitArea.y + e.hitArea.height).toBeLessThanOrEqual(
        370
      )
    }
  })
})

/**
 * 選択段の「はじめる」強調と左端固定 (TC-201, Issue #201)。
 *
 * - 行 2 (はじめる) の直前に追加間隔 20px が入り、行のタップ判定は
 *   行ピッチのまま (間隔は難易度行と「はじめる」行の判定の間の死域)。
 * - 「はじめる」は常時、共有スタイルの塗りだけを共有グローの色
 *   (CLICKABLE_GLOW_COLOR) に変えた専用スタイルを持ち、hover でも
 *   他の行の hover でも変わらない。全行が常駐グローを持つ。
 * - モード / 難易度行は Issue #272 で右端固定 (anchor.x = 1) に
 *   改定され、値の語が変わってもラベルの右端が setupRightX で
 *   動かない (Issue #201 の左端固定は廃止)。「もどる」は左上の
 *   独立要素のまま。
 */
describe('TitleScene の選択段の「はじめる」強調 (TC-201, Issue #201)', () => {
  interface EntryShape {
    label: string
    node: import('pixi.js').Container
    text: Text | null
    hitArea: Rectangle
    centerY: number
    hovered: boolean
  }
  interface Internals {
    entries: EntryShape[]
    setupEntries: EntryShape[]
    continueEntry: EntryShape | null
    underline: Graphics
  }
  const internals = (s: TitleScene): Internals => s as unknown as Internals

  /**
   * jsdom には Canvas 2D が無いため、PIXI のテキスト計測
   * (CanvasTextMetrics) が text.width を読むと例外になる。下線と
   * 実左端の検証に必要な計測だけを、実寸の導出と同じ
   * 「1 字 = 20px」の決定的なスタブへ差し替える (字間は PIXI 側が
   * letterSpacing から加算する)。
   */
  let savedCanvasRenderingContext2D: unknown
  function stubCanvasTextMetrics(): void {
    savedCanvasRenderingContext2D = (globalThis as Record<string, unknown>)
      .CanvasRenderingContext2D
    ;(globalThis as Record<string, unknown>).CanvasRenderingContext2D = class {}
    const ctx = {
      font: '',
      letterSpacing: '0px',
      textLetterSpacing: '0px',
      measureText: (text: string) => {
        const width = [...text].length * 20
        return {
          width,
          actualBoundingBoxLeft: 0,
          actualBoundingBoxRight: width,
          actualBoundingBoxAscent: 20,
          actualBoundingBoxDescent: 0,
        }
      },
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() => ctx) as never
    )
  }

  beforeEach(() => {
    stubCanvasTextMetrics()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    if (savedCanvasRenderingContext2D === undefined) {
      delete (globalThis as Record<string, unknown>).CanvasRenderingContext2D
    } else {
      ;(globalThis as Record<string, unknown>).CanvasRenderingContext2D =
        savedCanvasRenderingContext2D
    }
  })

  const scenes: TitleScene[] = []
  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
  })

  function makeScene(): {
    scene: TitleScene
    started: { kind: string; mode: string; difficulty: string }[]
  } {
    const started: { kind: string; mode: string; difficulty: string }[] = []
    const scene = new TitleScene(
      () => undefined,
      null,
      (kind, selection) =>
        started.push({
          kind,
          mode: selection.mode,
          difficulty: selection.difficulty,
        })
    )
    scenes.push(scene)
    return { scene, started }
  }

  /** 選択段の行を添字で引く (0=モード, 1=難易度, 2=はじめる, 3=もどる)。 */
  function setupEntry(scene: TitleScene, index: number): EntryShape {
    const e = internals(scene).setupEntries[index]
    if (!e) throw new Error(`選択段の行 ${index} が見つからない`)
    return e
  }

  function entryOf(scene: TitleScene, label: string): EntryShape {
    const t = internals(scene)
    const all = [
      ...t.entries,
      ...t.setupEntries,
      ...(t.continueEntry ? [t.continueEntry] : []),
    ]
    const e = all.find(x => x.label === label)
    if (!e) throw new Error(`メニュー行「${label}」が見つからない`)
    return e
  }

  function tap(scene: TitleScene, label: string): void {
    entryOf(scene, label).node.emit('pointertap', {} as FederatedPointerEvent)
  }

  function tapSetup(scene: TitleScene, index: number): void {
    setupEntry(scene, index).node.emit(
      'pointertap',
      {} as FederatedPointerEvent
    )
  }

  function textOf(entry: EntryShape): Text {
    if (!entry.text) throw new Error('選択段のテキスト行でない')
    return entry.text
  }

  // 共有 factory の通常時グロー (Issue #228: 操作行は OPERABLE_FONT_SIZE_PX)。
  const BASE_SHADOW = {
    color: CLICKABLE_GLOW_COLOR,
    alpha: CLICKABLE_GLOW_ALPHA,
    blur: OPERABLE_FONT_SIZE_PX * CLICKABLE_GLOW_BLUR_RATIO,
    angle: 0,
    distance: 0,
  }
  // 共有 factory の hover 時グロー (alpha と blur を強めたもの)。
  const HOVER_SHADOW = {
    color: CLICKABLE_GLOW_COLOR,
    alpha: CLICKABLE_HOVER_GLOW_ALPHA,
    blur: OPERABLE_FONT_SIZE_PX * CLICKABLE_HOVER_GLOW_BLUR_RATIO,
    angle: 0,
    distance: 0,
  }
  // もどる行だけは Issue #228 でも 20px の専用スタイル対 (blur は 20 × 14/128)。
  const BACK_SHADOW = {
    color: CLICKABLE_GLOW_COLOR,
    alpha: CLICKABLE_GLOW_ALPHA,
    blur: 20 * CLICKABLE_GLOW_BLUR_RATIO,
    angle: 0,
    distance: 0,
  }

  it('TC-201-T-01: 選択段の中心は既定 [127, 187, 267, もどる左上]、portrait で [167, 229, 311, もどる左上]、landscape へ戻すと復帰する (Issue #224 / #228)', () => {
    const { scene } = makeScene()
    const centers = () => internals(scene).setupEntries.map(e => e.centerY)
    const nodeYs = () => internals(scene).setupEntries.map(e => e.node.y)
    expect(centers()).toEqual([127, 187, 267, -236.1290322580645])
    expect(nodeYs()).toEqual([127, 187, 267, -236.1290322580645])

    scene.applyLayout(420, 740)
    expect(centers()).toEqual([167, 229, 311, -293.5483870967742])
    expect(nodeYs()).toEqual([167, 229, 311, -293.5483870967742])

    // 往復は冪等: landscape の値へ完全に戻る。
    scene.applyLayout(800, 650)
    expect(centers()).toEqual([127, 187, 267, -236.1290322580645])
    expect(nodeYs()).toEqual([127, 187, 267, -236.1290322580645])
  })

  it('TC-201-T-02: 選択段の操作行 3 行の hitArea は行ピッチの高さ (setupLineHeight) のままで、「はじめる」前の追加間隔は 20px の死域になる。もどる行だけは両向きとも BACK_BUTTON_ROW_HEIGHT_PX=46・y −23 (Issue #228)', () => {
    const { scene } = makeScene()
    for (const [viewW, viewH] of [
      [800, 650],
      [420, 740],
    ] as const) {
      scene.applyLayout(viewW, viewH)
      const layout = titleLayout(viewW, viewH)
      const rows = internals(scene).setupEntries
      for (const e of rows.slice(0, 3)) {
        expect(e.hitArea.height).toBe(layout.setupLineHeight)
        expect(e.hitArea.y).toBe(-layout.setupLineHeight / 2)
      }
      // もどる行は左上の独立要素: 判定帯は向きによらず 46 / −23。
      expect(rows[3].hitArea.height).toBe(BACK_BUTTON_ROW_HEIGHT_PX)
      expect(rows[3].hitArea.height).toBe(46)
      expect(rows[3].hitArea.y).toBe(-BACK_BUTTON_ROW_HEIGHT_PX / 2)
      expect(rows[3].hitArea.y).toBe(-23)
      // 難易度行の判定下端 < 「はじめる」行の判定上端 (重ならない)。
      const difficulty = rows[1]
      const start = rows[2]
      const difficultyBottom =
        difficulty.centerY + difficulty.hitArea.y + difficulty.hitArea.height
      const startTop = start.centerY + start.hitArea.y
      expect(startTop).toBeGreaterThan(difficultyBottom)
      expect(startTop - difficultyBottom).toBe(20)
    }
  })

  it('TC-201-T-03: 静止時、「はじめる」だけが塗りが共有グロー色で、モード/難易度は基本スタイル (白、OPERABLE_FONT_SIZE_PX)。もどるだけが 20px の専用スタイル対。全行が共有 factory の常駐グローを持ち、書体は同一', () => {
    const { scene } = makeScene()
    const mode = textOf(setupEntry(scene, 0))
    const difficulty = textOf(setupEntry(scene, 1))
    const start = textOf(setupEntry(scene, 2))
    const back = textOf(setupEntry(scene, 3))

    expect(CLICKABLE_GLOW_COLOR).toBe(0xa5e8fa)
    expect(start.style.fill).toBe(CLICKABLE_GLOW_COLOR)
    expect(difficulty.style.fill).toBe(CLICKABLE_FILL)
    expect(difficulty.style.fill).toBe(0xffffff)
    expect(start.style.fill).not.toBe(difficulty.style.fill)
    // 書体・字間は共有 factory と同一 (違うのは「はじめる」の塗りだけ)。
    expect(start.style.fontFamily).toBe(difficulty.style.fontFamily)
    expect(start.style.fontFamily).toBe(CLICKABLE_FONT_FAMILY)
    expect(start.style.fontSize).toBe(difficulty.style.fontSize)
    expect(start.style.fontSize).toBe(OPERABLE_FONT_SIZE_PX)
    expect(start.style.fontWeight).toBe(difficulty.style.fontWeight)
    expect(start.style.fontWeight).toBe(CLICKABLE_FONT_WEIGHT)
    expect(start.style.letterSpacing).toBe(difficulty.style.letterSpacing)
    expect(start.style.letterSpacing).toBe(CLICKABLE_LETTER_SPACING)
    expect(start.style.letterSpacing).toBe(0)

    // モード/難易度/はじめるは基本スタイルと同じ常駐グローを持つ
    // (blur は OPERABLE_FONT_SIZE_PX × 14/128 = 5.46875)。
    expect(BASE_SHADOW.blur).toBeCloseTo(5.46875, 5)
    expect(start.style.dropShadow).toMatchObject(BASE_SHADOW)
    expect(start.style.dropShadow).toEqual(difficulty.style.dropShadow)
    expect(start.style.dropShadow).toEqual(
      clickableTextStyle(OPERABLE_FONT_SIZE_PX).dropShadow
    )
    for (const other of [mode, difficulty]) {
      expect(other.style.fill).toBe(CLICKABLE_FILL)
      expect(other.style.dropShadow).toMatchObject(BASE_SHADOW)
    }
    // もどるは 20px の専用対: 塗りは白、グローは 20px 側 (blur 2.1875)。
    expect(back.style.fontSize).toBe(20)
    expect(back.style.fill).toBe(CLICKABLE_FILL)
    expect(back.style.dropShadow).toMatchObject(BACK_SHADOW)
    expect(back.style.dropShadow).toEqual(clickableTextStyle(20).dropShadow)
  })

  it('TC-201-T-04: 難易度行は pointerover で共有 factory の hover スタイルへ切り替わり、pointerout で基本スタイルへ戻る', () => {
    const { scene } = makeScene()
    const difficultyEntry = setupEntry(scene, 1)
    const difficulty = textOf(difficultyEntry)
    expect(difficulty.style.fill).toBe(CLICKABLE_FILL)
    expect(difficulty.style.dropShadow).toMatchObject(BASE_SHADOW)

    difficultyEntry.node.emit('pointerover', {} as FederatedPointerEvent)
    expect(difficultyEntry.hovered).toBe(true)
    // hover でも塗りは白のまま、グローだけが強まる (factory の hover)。
    expect(difficulty.style.fill).toBe(CLICKABLE_FILL)
    expect(difficulty.style.fill).toBe(
      clickableHoverTextStyle(OPERABLE_FONT_SIZE_PX).fill
    )
    expect(difficulty.style.dropShadow).toMatchObject(HOVER_SHADOW)
    expect(difficulty.style.dropShadow).toEqual(
      clickableHoverTextStyle(OPERABLE_FONT_SIZE_PX).dropShadow
    )

    difficultyEntry.node.emit('pointerout', {} as FederatedPointerEvent)
    expect(difficultyEntry.hovered).toBe(false)
    expect(difficulty.style.fill).toBe(CLICKABLE_FILL)
    expect(difficulty.style.dropShadow).toMatchObject(BASE_SHADOW)
    expect(difficulty.style.dropShadow).toEqual(
      clickableTextStyle(OPERABLE_FONT_SIZE_PX).dropShadow
    )
  })

  it('TC-201-T-05: 「はじめる」の hover 往復は専用スタイルのまま (hovered は false に戻る) で、他行の hover 往復でも変わらない', () => {
    const { scene } = makeScene()
    const startEntry = setupEntry(scene, 2)
    const start = textOf(startEntry)

    startEntry.node.emit('pointerover', {} as FederatedPointerEvent)
    expect(startEntry.hovered).toBe(true)
    expect(start.style.fill).toBe(CLICKABLE_GLOW_COLOR)
    expect(start.style.dropShadow).toMatchObject(BASE_SHADOW)
    startEntry.node.emit('pointerout', {} as FederatedPointerEvent)
    expect(startEntry.hovered).toBe(false)
    expect(start.style.fill).toBe(CLICKABLE_GLOW_COLOR)
    expect(start.style.dropShadow).toMatchObject(BASE_SHADOW)

    // 難易度行の hover 往復は「はじめる」のスタイルへ波及しない。
    const difficultyEntry = setupEntry(scene, 1)
    difficultyEntry.node.emit('pointerover', {} as FederatedPointerEvent)
    difficultyEntry.node.emit('pointerout', {} as FederatedPointerEvent)
    expect(start.style.fill).toBe(CLICKABLE_GLOW_COLOR)
    expect(start.style.dropShadow).toMatchObject(BASE_SHADOW)
  })

  it('TC-201-T-06: 難易度・モードの全ての語でラベル右端 (anchor.x = 1, x = +310 固定、右端 = setupRightX 392) は動かず、「はじめる」もフォールバック表示で右寄せ (Issue #272 で左端固定を改定)', () => {
    const { scene } = makeScene()
    tap(scene, 'シングル')
    expect(scene.getStage()).toBe('setup')

    // 難易度: やさしい → ふつう → むずかしい → やさしい の全語で固定。
    const difficultyEntry = setupEntry(scene, 1)
    const difficulty = textOf(difficultyEntry)
    const difficultyWords: string[] = []
    const difficultyXs: number[] = []
    const difficultyAnchors: number[] = []
    const difficultyRights: number[] = []
    for (let i = 0; i < 4; i++) {
      difficultyWords.push(scene.getSelection().difficulty)
      difficultyXs.push(difficulty.x)
      difficultyAnchors.push(difficulty.anchor.x)
      // 描画上の実右端 (update() の下線と同じ式の右端版)。定数だけでなく
      // 実右端そのものが全語で不変であることを守る (Issue #272)。
      difficultyRights.push(
        difficultyEntry.node.x +
          difficulty.x -
          difficulty.anchor.x * difficulty.width +
          difficulty.width
      )
      if (i < 3) tapSetup(scene, 1)
    }
    expect(difficultyWords).toEqual(['easy', 'normal', 'hard', 'easy'])
    expect(difficultyAnchors).toEqual([1, 1, 1, 1])
    expect(difficultyXs).toEqual([310, 310, 310, 310])
    // ノードはバンド中心 (右端 392 − 620/2 = 82)、実右端は
    // 82 + 310 = 392 = setupRightX で不変。
    expect(difficultyEntry.node.x).toBe(82)
    expect(difficultyRights).toEqual([392, 392, 392, 392])

    // モード: タイムアタック → スコアアタック → タイムアタック でも固定。
    const modeEntry = setupEntry(scene, 0)
    const mode = textOf(modeEntry)
    const modeWords: string[] = []
    const modeXs: number[] = []
    const modeAnchors: number[] = []
    const modeRights: number[] = []
    for (let i = 0; i < 3; i++) {
      modeWords.push(scene.getSelection().mode)
      modeXs.push(mode.x)
      modeAnchors.push(mode.anchor.x)
      modeRights.push(
        modeEntry.node.x + mode.x - mode.anchor.x * mode.width + mode.width
      )
      if (i < 2) tapSetup(scene, 0)
    }
    expect(modeWords).toEqual(['timeAttack', 'scoreAttack', 'timeAttack'])
    expect(modeAnchors).toEqual([1, 1, 1])
    expect(modeXs).toEqual([310, 310, 310])
    expect(modeEntry.node.x).toBe(82)
    expect(modeRights).toEqual([392, 392, 392])

    // 「はじめる」は Issue #226/#228 で右寄せ: フォールバック表示では
    // anchor (1, 0.5)、text.x = +310 (バンド半幅)、字形の右端 =
    // ノード x + 310 = setupRightX (392) で、モード/難易度の語を
    // 循環させた後でも不変。「もどる」は Issue #224 で左上の独立
    // 要素となり左端固定アンカー。
    const startEntry = setupEntry(scene, 2)
    const start = textOf(startEntry)
    expect(start.anchor.x).toBe(1)
    expect(start.anchor.y).toBe(0.5)
    expect(start.x).toBe(310)
    expect(startEntry.node.x).toBe(82)
    expect(startEntry.node.x).toBe(392 - 310)
    // 字形右端 = node.x + text.x − anchor.x × width + width = node.x + 310。
    expect(
      startEntry.node.x + start.x - start.anchor.x * start.width + start.width
    ).toBe(392)
    expect(textOf(setupEntry(scene, 3)).anchor.x).toBe(0)
  })

  it('N228-T-10: モード 2 × 難易度 3 × 言語 ja/en の全組合せで、モード/難易度ラベルの anchor.x・text.x・ノード位置・実右端・判定が不変 (Issue #272 の右端不変マトリクス)', () => {
    const modes = ['timeAttack', 'scoreAttack'] as const
    const difficulties = ['easy', 'normal', 'hard'] as const
    const snapshots = new Set<string>()
    try {
      for (const lang of ['ja', 'en'] as const) {
        setLanguage(lang)
        const { scene } = makeScene()
        scene.refreshLanguage()
        // メイン段の先頭行 (シングル) をタップして選択段へ (言語非依存)。
        internals(scene).entries[0].node.emit(
          'pointertap',
          {} as FederatedPointerEvent
        )
        expect(scene.getStage()).toBe('setup')
        const modeEntry = setupEntry(scene, 0)
        const diffEntry = setupEntry(scene, 1)
        const rightOf = (entry: EntryShape): number => {
          const text = textOf(entry)
          return entry.node.x + text.x - text.anchor.x * text.width + text.width
        }
        for (const mode of modes) {
          while (scene.getSelection().mode !== mode) tapSetup(scene, 0)
          for (const difficulty of difficulties) {
            while (scene.getSelection().difficulty !== difficulty) {
              tapSetup(scene, 1)
            }
            const modeText = textOf(modeEntry)
            const diffText = textOf(diffEntry)
            snapshots.add(
              JSON.stringify({
                modeAnchor: modeText.anchor.x,
                modeX: modeText.x,
                modeNodeX: modeEntry.node.x,
                modeRight: rightOf(modeEntry),
                diffAnchor: diffText.anchor.x,
                diffX: diffText.x,
                diffNodeX: diffEntry.node.x,
                diffRight: rightOf(diffEntry),
                modeHit: [
                  modeEntry.hitArea.x,
                  modeEntry.hitArea.y,
                  modeEntry.hitArea.width,
                  modeEntry.hitArea.height,
                ],
                diffHit: [
                  diffEntry.hitArea.x,
                  diffEntry.hitArea.y,
                  diffEntry.hitArea.width,
                  diffEntry.hitArea.height,
                ],
              })
            )
          }
        }
      }
    } finally {
      setLanguage('ja')
    }
    // 12 組合せすべてで同一の幾何 (言語差も無い)。
    expect(snapshots.size).toBe(1)
    const only = JSON.parse([...snapshots][0]) as {
      modeAnchor: number
      modeX: number
      modeRight: number
      diffAnchor: number
      diffX: number
      diffRight: number
    }
    expect(only.modeAnchor).toBe(1)
    expect(only.diffAnchor).toBe(1)
    expect(only.modeX).toBe(310)
    expect(only.diffX).toBe(310)
    expect(only.modeRight).toBe(392)
    expect(only.diffRight).toBe(392)
  })

  it('TC-201-T-07: モード / 難易度を変えて「もどる」→再入場しても、「はじめる」の専用スタイルと行中心は変わらない', () => {
    const { scene } = makeScene()
    tap(scene, 'シングル')
    tapSetup(scene, 0) // モード循環 (ラベル更新)
    tapSetup(scene, 1) // 難易度循環 (ラベル更新)
    tap(scene, 'もどる')
    expect(scene.getStage()).toBe('main')

    tap(scene, 'シングル')
    expect(scene.getStage()).toBe('setup')
    const start = textOf(setupEntry(scene, 2))
    expect(start.style.fill).toBe(CLICKABLE_GLOW_COLOR)
    expect(start.style.dropShadow).toMatchObject(BASE_SHADOW)
    expect(internals(scene).setupEntries.map(e => e.centerY)).toEqual([
      127, 187, 267, -236.1290322580645,
    ])
    expect(internals(scene).setupEntries.map(e => e.node.y)).toEqual([
      127, 187, 267, -236.1290322580645,
    ])
  })

  it('TC-201-T-08: 非既定のモード / 難易度を選んで「はじめる」を押すと onStartGame が選択どおりちょうど 1 回発火する', () => {
    const { scene, started } = makeScene()
    tap(scene, 'バトル')
    tapSetup(scene, 0) // timeAttack → scoreAttack
    tapSetup(scene, 1) // easy → normal
    tapSetup(scene, 1) // normal → hard
    expect(scene.getSelection()).toEqual({
      mode: 'scoreAttack',
      difficulty: 'hard',
    })
    tap(scene, 'はじめる')
    expect(started).toEqual([
      { kind: 'battle', mode: 'scoreAttack', difficulty: 'hard' },
    ])
  })

  it('TC-201-T-09: 選択段で hover した行の下線はテキストの実左端から実幅で引かれる (難易度・「はじめる」とも右端 = setupRightX 392、下線 dy は +34)', () => {
    const { scene } = makeScene()
    tap(scene, 'シングル')
    expect(scene.getStage()).toBe('setup')

    // 下線 Graphics の bounds (TC-85-T-15 と同じ読み方)。線幅 1 の
    // ため bounds は線の両端へ 0.5px ずつ広がる (y を中心で読むのと
    // 同じ理由で、x は両端から 0.5px 差し引いて読む)。
    const underlineBounds = () => internals(scene).underline.getLocalBounds()

    // 難易度行 (右寄せ、anchor.x = 1, text.x = +310): 下線は実左端
    // (setupRightX 392 − 実幅) からテキストの実幅ぶん引かれる
    // (Issue #272)。
    const difficultyEntry = setupEntry(scene, 1)
    const difficulty = textOf(difficultyEntry)
    difficultyEntry.node.emit('pointerover', {} as FederatedPointerEvent)
    scene.update(16)
    const difficultyWidth = difficulty.width
    let b = underlineBounds()
    expect(b.minX).toBeCloseTo(392 - difficultyWidth - 0.5, 5)
    expect(b.maxX).toBeCloseTo(392 + 0.5, 5)
    expect(b.maxX - b.minX - 1).toBeCloseTo(difficultyWidth, 5)
    expect((b.minY + b.maxY) / 2).toBeCloseTo(difficultyEntry.centerY + 34, 5)
    difficultyEntry.node.emit('pointerout', {} as FederatedPointerEvent)

    // 「はじめる」(右寄せ、anchor.x = 1, text.x = +310): 下線は
    // setupRightX (392) − 実幅 w から引かれる。
    const startEntry = setupEntry(scene, 2)
    const start = textOf(startEntry)
    startEntry.node.emit('pointerover', {} as FederatedPointerEvent)
    scene.update(16)
    const startWidth = start.width
    const startLeft = 392 - startWidth
    b = underlineBounds()
    expect(b.minX).toBeCloseTo(startLeft - 0.5, 5)
    expect(b.maxX).toBeCloseTo(startLeft + startWidth + 0.5, 5)
    expect(b.maxX - b.minX - 1).toBeCloseTo(startWidth, 5)
    expect((b.minY + b.maxY) / 2).toBeCloseTo(startEntry.centerY + 34, 5)
  })

  // ------------------------------------------------------------------
  // Issue #252: portrait 選択段のモード / 難易度行だけのスコープ例外
  // (36px)。landscape は従来通り 50px。アンカーは Issue #272 で
  // 両向きとも右端固定 (x = +310) に統一した。
  // ------------------------------------------------------------------

  // portrait 例外の通常時グロー (blur は 36 × 14/128 = 3.9375)。
  const PORTRAIT_SHADOW = {
    color: CLICKABLE_GLOW_COLOR,
    alpha: CLICKABLE_GLOW_ALPHA,
    blur: 36 * CLICKABLE_GLOW_BLUR_RATIO,
    angle: 0,
    distance: 0,
  }
  // portrait 例外の hover 時グロー (blur は 36 × 28/128 = 7.875)。
  const PORTRAIT_HOVER_SHADOW = {
    color: CLICKABLE_GLOW_COLOR,
    alpha: CLICKABLE_HOVER_GLOW_ALPHA,
    blur: 36 * CLICKABLE_HOVER_GLOW_BLUR_RATIO,
    angle: 0,
    distance: 0,
  }

  it('P252-T-01: portrait (420×740) ではモード / 難易度行だけが例外の 36px になり、右端は setupRightX 202 (右端固定、Issue #272) で、もどる行は 20px のまま', () => {
    const { scene } = makeScene()
    scene.applyLayout(420, 740)
    const mode = textOf(setupEntry(scene, 0))
    const difficulty = textOf(setupEntry(scene, 1))
    for (const text of [mode, difficulty]) {
      expect(text.style.fontSize).toBe(36)
      expect(text.style.fontSize).not.toBe(OPERABLE_FONT_SIZE_PX)
      expect(text.style.dropShadow).toMatchObject(PORTRAIT_SHADOW)
      expect(text.style.dropShadow).toEqual(clickableTextStyle(36).dropShadow)
      expect(text.x).toBe(310)
      expect(text.anchor.x).toBe(1)
    }
    // 実右端 = ノード x (−108 = setupRightX 202 − バンド半幅 310) + 310。
    for (const index of [0, 1]) {
      const entry = setupEntry(scene, index)
      expect(entry.node.x).toBe(-108)
      expect(entry.node.x + textOf(entry).x).toBe(202)
    }
    // 例外はモード / 難易度行だけ: もどる行は従来通り 20px。
    expect(textOf(setupEntry(scene, 3)).style.fontSize).toBe(20)
  })

  it('P252-T-02: landscape (800×650) ではモード / 難易度行は従来通り 50px で、例外は一切かからない (右端固定は両向き共通、Issue #272)', () => {
    const { scene } = makeScene()
    scene.applyLayout(800, 650)
    for (const index of [0, 1]) {
      const entry = setupEntry(scene, index)
      const text = textOf(entry)
      expect(text.style.fontSize).toBe(OPERABLE_FONT_SIZE_PX)
      expect(text.style.fontSize).toBe(50)
      expect(text.style.dropShadow).toMatchObject(BASE_SHADOW)
      expect(text.x).toBe(310)
      expect(text.anchor.x).toBe(1)
      expect(entry.node.x).toBe(82)
      expect(entry.node.x + text.x).toBe(392)
    }
  })

  it('P252-T-03: portrait → landscape → portrait の往復で例外 (36px) と通常 (50px) が完全に戻り、hover 中の向き切替でも hover 対のままサイズだけが追随する (x = +310 は両向き不変、Issue #272)', () => {
    const { scene } = makeScene()
    const modeEntry = setupEntry(scene, 0)
    const mode = textOf(modeEntry)
    const difficulty = textOf(setupEntry(scene, 1))

    scene.applyLayout(420, 740)
    expect(mode.style.fontSize).toBe(36)
    expect(difficulty.style.fontSize).toBe(36)
    expect(mode.x).toBe(310)
    expect(difficulty.x).toBe(310)

    // portrait で hover したまま landscape へ: hover 対のまま 50px へ。
    modeEntry.node.emit('pointerover', {} as FederatedPointerEvent)
    expect(modeEntry.hovered).toBe(true)
    expect(mode.style.fontSize).toBe(36)
    expect(mode.style.dropShadow).toMatchObject(PORTRAIT_HOVER_SHADOW)
    expect(mode.style.dropShadow).toEqual(
      clickableHoverTextStyle(36).dropShadow
    )
    scene.applyLayout(800, 650)
    expect(mode.style.fontSize).toBe(OPERABLE_FONT_SIZE_PX)
    expect(mode.style.dropShadow).toMatchObject(HOVER_SHADOW)
    expect(mode.x).toBe(310)
    expect(difficulty.style.fontSize).toBe(OPERABLE_FONT_SIZE_PX)
    expect(difficulty.x).toBe(310)
    modeEntry.node.emit('pointerout', {} as FederatedPointerEvent)
    expect(mode.style.fontSize).toBe(OPERABLE_FONT_SIZE_PX)
    expect(mode.style.dropShadow).toMatchObject(BASE_SHADOW)

    // portrait へ戻すと例外が再適用される (残留しない往復)。
    scene.applyLayout(420, 740)
    expect(mode.style.fontSize).toBe(36)
    expect(mode.style.dropShadow).toMatchObject(PORTRAIT_SHADOW)
    expect(mode.x).toBe(310)
    expect(difficulty.style.fontSize).toBe(36)
    expect(difficulty.x).toBe(310)
  })

  it('P252-T-04: portrait でもモード / 難易度の全ての語でラベル右端 (anchor.x = 1, x = +310 固定、実右端 202) は動かない (Issue #272 の不変条件の portrait 形)', () => {
    const { scene } = makeScene()
    tap(scene, 'シングル')
    expect(scene.getStage()).toBe('setup')
    scene.applyLayout(420, 740)

    const modeEntry = setupEntry(scene, 0)
    const mode = textOf(modeEntry)
    const modeWords: string[] = []
    const modeRights: number[] = []
    for (let i = 0; i < 3; i++) {
      modeWords.push(scene.getSelection().mode)
      expect(mode.x).toBe(310)
      expect(mode.anchor.x).toBe(1)
      expect(mode.style.fontSize).toBe(36)
      modeRights.push(
        modeEntry.node.x + mode.x - mode.anchor.x * mode.width + mode.width
      )
      if (i < 2) tapSetup(scene, 0)
    }
    expect(modeWords).toEqual(['timeAttack', 'scoreAttack', 'timeAttack'])
    expect(modeRights).toEqual([202, 202, 202])

    const difficultyEntry = setupEntry(scene, 1)
    const difficulty = textOf(difficultyEntry)
    const difficultyWords: string[] = []
    const difficultyRights: number[] = []
    for (let i = 0; i < 4; i++) {
      difficultyWords.push(scene.getSelection().difficulty)
      expect(difficulty.x).toBe(310)
      expect(difficulty.anchor.x).toBe(1)
      expect(difficulty.style.fontSize).toBe(36)
      difficultyRights.push(
        difficultyEntry.node.x +
          difficulty.x -
          difficulty.anchor.x * difficulty.width +
          difficulty.width
      )
      if (i < 3) tapSetup(scene, 1)
    }
    expect(difficultyWords).toEqual(['easy', 'normal', 'hard', 'easy'])
    expect(difficultyRights).toEqual([202, 202, 202, 202])
  })
})

/**
 * 選択段の共有クリック可能スタイル (Issue #198)。
 *
 * Issue #201 の例外 (「はじめる」の塗りだけ CLICKABLE_GLOW_COLOR)
 * を含めた形で共有スタイルを守る。モード / 難易度行のアンカーは
 * Issue #272 で右端固定へ改定した。
 */
describe('TitleScene の選択段スタイル (Issue #198)', () => {
  const scenes: TitleScene[] = []
  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
  })

  function expectClickable(
    style: import('pixi.js').TextStyle,
    fontSize: number,
    hover = false
  ) {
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

  interface SetupEntryShape {
    label: string
    node: import('pixi.js').Container
    text: Text | null
    hovered: boolean
  }

  function setupEntriesOf(s: TitleScene): SetupEntryShape[] {
    return (s as unknown as { setupEntries: SetupEntryShape[] }).setupEntries
  }

  it('TC-198-T-01: 選択段のモード/難易度/はじめるは共有クリック可能スタイル (OPERABLE_FONT_SIZE_PX) で、もどるだけが 20px の専用対。text.x は [+310, +310, +310, 0] (モード/難易度/はじめるは Issue #272 で右寄せ、「はじめる」は塗りも専用)', () => {
    const scene = new TitleScene(() => {})
    scenes.push(scene)
    const entries = setupEntriesOf(scene)
    expect(entries.length).toBe(4)
    // 行順: 0=モード (右寄せ x=+310), 1=難易度 (右寄せ x=+310),
    // 2=はじめる (右寄せ x=+310、anchor (1, 0.5)、塗りのみ CLICKABLE_GLOW_COLOR),
    // 3=もどる (x=0、20px 専用対)。
    const expectedX = [310, 310, 310, 0]
    entries.forEach((entry, i) => {
      if (!entry.text) throw new Error('選択段の text が見つからない')
      const size = i === 3 ? 20 : OPERABLE_FONT_SIZE_PX
      if (i === 2) {
        // 「はじめる」は塗りと右寄せアンカーだけが違うので、それ以外を
        // 共有として守る。
        expect(entry.text.style.fill).toBe(CLICKABLE_GLOW_COLOR)
        expect(entry.text.anchor.x).toBe(1)
        expect(entry.text.anchor.y).toBe(0.5)
        const fill = entry.text.style.fill
        entry.text.style.fill = CLICKABLE_FILL
        try {
          expectClickable(entry.text.style, size)
        } finally {
          entry.text.style.fill = fill
        }
      } else {
        expectClickable(entry.text.style, size)
      }
      expect(entry.text.style.align).toBe('center')
      expect(entry.text.x).toBe(expectedX[i])
    })
  })

  it('TC-198-T-02: 選択段の行は hover で hover スタイルへ切り替わり、pointerout で元のインスタンスに戻る (モード行は OPERABLE、もどる行は 20px 対)', () => {
    const scene = new TitleScene(() => {})
    scenes.push(scene)
    const entry = setupEntriesOf(scene)[0]
    if (!entry.text) throw new Error('選択段の text が見つからない')
    const base = entry.text.style
    entry.node.emit('pointerover', {} as FederatedPointerEvent)
    expect(entry.hovered).toBe(true)
    expect(entry.text.style).not.toBe(base)
    expectClickable(entry.text.style, OPERABLE_FONT_SIZE_PX, true)
    entry.node.emit('pointerout', {} as FederatedPointerEvent)
    expect(entry.hovered).toBe(false)
    expect(entry.text.style).toBe(base)
    // もどる行は 20px 対の hover へ切り替わる。
    const back = setupEntriesOf(scene)[3]
    if (!back.text) throw new Error('選択段の text が見つからない')
    const backBase = back.text.style
    back.node.emit('pointerover', {} as FederatedPointerEvent)
    expect(back.text.style).not.toBe(backBase)
    expectClickable(back.text.style, 20, true)
    back.node.emit('pointerout', {} as FederatedPointerEvent)
    expect(back.text.style).toBe(backBase)
  })
})

/**
 * 問題段のサブフェーズ (Issue #223) と右下配置 (Issue #224) の追加観点。
 *
 * 既存の P187-T-* / TC-201-T-* が段遷移の基本と選択段の絶対値を固定して
 * いるのに対し、ここでは players→form の状態遷移・人数の保持と上書き・
 * 表示排他・ヒットバンド境界・言語切替追随だけを 1 テスト 1 観点で固定
 * する。内部配列 (problemPlayerEntries 等) は TitleScene.test.ts の
 * 既存流儀どおり internals 経由で参照する。
 */
import { problemPanelModeFor } from '../lib/problemPanel'
import { ResultScene } from './ResultScene'

describe('TitleScene 問題段フェーズと右下配置 (Issue #223 / #224)', () => {
  interface EntryT {
    action: string
    label: string
    node: import('pixi.js').Container
    text: Text | null
    sprite: import('pixi.js').Sprite | null
    hitArea: Rectangle
    centerY: number
    hovered: boolean
  }
  interface InternalsT {
    entries: EntryT[]
    setupEntries: EntryT[]
    problemEntries: EntryT[]
    problemPlayerEntries: EntryT[]
    continueEntry: EntryT | null
    underline: Graphics
  }
  const internals = (s: TitleScene): InternalsT => s as unknown as InternalsT

  let keyboard: KeyboardManager
  const scenes: TitleScene[] = []
  const unsubs: (() => void)[] = []

  beforeEach(() => {
    localStorage.clear()
    setLanguage('ja')
    keyboard = new KeyboardManager()
    keyboard.attach(window)
  })

  afterEach(() => {
    for (const u of unsubs.splice(0)) u()
    keyboard.detach()
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
    localStorage.clear()
    setLanguage('ja')
  })

  function makeScene(onStageChange: () => void = () => undefined): TitleScene {
    const scene = new TitleScene(
      () => undefined,
      null,
      null,
      null,
      onStageChange
    )
    scenes.push(scene)
    unsubs.push(scene.attachInputs(keyboard))
    return scene
  }

  function fire(key: string): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    )
  }

  function tapEntry(entry: EntryT): void {
    entry.node.emit('pointertap', {} as FederatedPointerEvent)
  }

  /** メイン段の「問題」行タップで問題段 (players) へ進む。 */
  function openProblem(scene: TitleScene): void {
    const e = internals(scene).entries.find(x => x.action === 'problem')
    if (!e) throw new Error('問題行が見つからない')
    tapEntry(e)
  }

  function playerEntry(scene: TitleScene, kind: 'single' | 'battle'): EntryT {
    const e = internals(scene).problemPlayerEntries.find(x => x.action === kind)
    if (!e) throw new Error(`人数行 ${kind} が見つからない`)
    return e
  }

  it('P223-T-05: 問題段を開いただけ (players) ではパネルは出ず、人数を選んで form へ遷移した時点で初めて problemPanelModeFor が problem を返す', () => {
    const onStageChange = vi.fn()
    const scene = makeScene(onStageChange)
    openProblem(scene)
    expect(scene.getStage()).toBe('problem')
    expect(scene.getProblemPhase()).toBe('players')
    expect(onStageChange).toHaveBeenCalledTimes(1)
    // 段だけではパネルは出ない (main の同期がこの純粋関数に委ねる前提)。
    expect(
      problemPanelModeFor(
        'title',
        scene.getStage(),
        false,
        scene.getProblemPhase()
      )
    ).toBeNull()
    tapEntry(playerEntry(scene, 'battle'))
    expect(scene.getProblemPhase()).toBe('form')
    expect(onStageChange).toHaveBeenCalledTimes(2)
    expect(
      problemPanelModeFor(
        'title',
        scene.getStage(),
        false,
        scene.getProblemPhase()
      )
    ).toBe('problem')
  })

  it('P223-T-06: 人数行タップで バトル→form へ進み getProblemPlayers() が battle を返す', () => {
    const scene = makeScene()
    openProblem(scene)
    tapEntry(playerEntry(scene, 'battle'))
    expect(scene.getStage()).toBe('problem')
    expect(scene.getProblemPhase()).toBe('form')
    expect(scene.getProblemPlayers()).toBe('battle')
  })

  it('P223-T-07: form で もどるタップ→players へ戻り、人数を選び直すたびに最後の選択で上書きされる', () => {
    const scene = makeScene()
    openProblem(scene)
    tapEntry(playerEntry(scene, 'battle'))
    expect(scene.getProblemPlayers()).toBe('battle')
    const back = internals(scene).problemEntries[0]
    tapEntry(back)
    expect(scene.getProblemPhase()).toBe('players')
    expect(scene.getStage()).toBe('problem')
    tapEntry(playerEntry(scene, 'single'))
    expect(scene.getProblemPhase()).toBe('form')
    expect(scene.getProblemPlayers()).toBe('single')
    tapEntry(back)
    tapEntry(playerEntry(scene, 'battle'))
    expect(scene.getProblemPlayers()).toBe('battle')
  })

  it('P223-T-08: form フェーズでキー 1 / 2 を押しても phase・players は変わらない (DOM フォーム側へ委譲)', () => {
    const onStageChange = vi.fn()
    const scene = makeScene(onStageChange)
    fire('3')
    fire('1') // players: シングル確定 → form
    expect(scene.getProblemPhase()).toBe('form')
    expect(scene.getProblemPlayers()).toBe('single')
    const calls = onStageChange.mock.calls.length
    fire('1')
    fire('2')
    expect(scene.getProblemPhase()).toBe('form')
    expect(scene.getProblemPlayers()).toBe('single')
    expect(onStageChange).toHaveBeenCalledTimes(calls)
  })

  it('P223-T-09: problem→main→problem と再入すると必ず phase=players から開く', () => {
    const scene = makeScene()
    fire('3')
    fire('2') // バトル確定 → form
    expect(scene.getProblemPhase()).toBe('form')
    fire('Escape') // form → players
    expect(scene.getProblemPhase()).toBe('players')
    fire('Escape') // players → main
    expect(scene.getStage()).toBe('main')
    fire('3')
    expect(scene.getStage()).toBe('problem')
    expect(scene.getProblemPhase()).toBe('players')
  })

  it('P223-T-10: 再入時も getProblemPlayers() は最後の選択を保持する (phase は players に戻るが人数は黙って初期値へ戻らない)', () => {
    const scene = makeScene()
    fire('3')
    fire('2')
    expect(scene.getProblemPlayers()).toBe('battle')
    fire('Escape')
    fire('Escape')
    fire('3')
    expect(scene.getProblemPhase()).toBe('players')
    expect(scene.getProblemPlayers()).toBe('battle')
  })

  it('P223-T-14: 人数行は 1 回タップで form へ進み、その行は不可視になるため二重タップは届かない (onStageChange は遷移 1 回分だけ)', () => {
    const onStageChange = vi.fn()
    const scene = makeScene(onStageChange)
    openProblem(scene)
    const entry = playerEntry(scene, 'battle')
    expect(entry.node.visible).toBe(true)
    tapEntry(entry)
    expect(scene.getProblemPhase()).toBe('form')
    // form では人数行が隠れる = 実機のヒットテストでは 2 回目の
    // タップはこの行に届かない (emit の直接発火は可視性を経由しない
    // ため、ここでは「隠れること」自体を二重発火防止の根拠として固定)。
    expect(entry.node.visible).toBe(false)
    expect(onStageChange).toHaveBeenCalledTimes(2) // 開く 1 回 + 遷移 1 回
  })

  it('P224-T-17: problem/players では人数行 2 行と もどる だけが可視で、form では人数行が不可視になる (表示排他 DT-5)', () => {
    const scene = makeScene()
    openProblem(scene)
    const ints = internals(scene)
    for (const e of ints.problemPlayerEntries) {
      expect(e.node.visible).toBe(true)
    }
    for (const e of ints.problemEntries) expect(e.node.visible).toBe(true)
    for (const e of ints.entries) expect(e.node.visible).toBe(false)
    for (const e of ints.setupEntries) expect(e.node.visible).toBe(false)
    tapEntry(playerEntry(scene, 'single'))
    for (const e of ints.problemPlayerEntries) {
      expect(e.node.visible).toBe(false)
    }
    for (const e of ints.problemEntries) expect(e.node.visible).toBe(true)
  })

  it('P224-T-18: 問題段の全フェーズで「つづきから」行は不可視 (メイン段専用の行が問題段へ漏れない)', () => {
    const scene = makeScene()
    scene.setContinueAvailable(true)
    const ints = internals(scene)
    expect(ints.continueEntry?.node.visible).toBe(true)
    openProblem(scene)
    expect(ints.continueEntry?.node.visible).toBe(false)
    tapEntry(playerEntry(scene, 'single'))
    expect(scene.getProblemPhase()).toBe('form')
    expect(ints.continueEntry?.node.visible).toBe(false)
  })

  it('P224-T-24: 選択段の行バンドは右端 392・左端 −228 (landscape、幅 620) で、バンド外は hitArea に含まれない', () => {
    const scene = makeScene()
    const ints = internals(scene)
    for (const e of ints.setupEntries.slice(0, 3)) {
      expect(e.node.x).toBe(82) // バンド左端 + 半幅 = 右端 392 − 620 + 310
      expect(e.hitArea.x).toBe(-310)
      expect(e.hitArea.width).toBe(620)
      expect(e.hitArea.contains(-310, 0)).toBe(true) // 左端 −228 相当
      expect(e.hitArea.contains(309, 0)).toBe(true)
      expect(e.hitArea.contains(310, 0)).toBe(false) // 右端 392 の 1px 外
      expect(e.hitArea.contains(-311, 0)).toBe(false) // 左端 −228 の 1px 外
    }
    // もどる はバンドのスタックには居ない (左上の独立要素)。
    expect(ints.setupEntries[3].node.x).toBe(-392)
  })

  it('P224-T-25: タイトル もどる のヒット矩形は x∈[−392,−282]・幅 110 で、右隣 (−281 相当) は含まれない', () => {
    const scene = makeScene()
    openProblem(scene)
    const back = internals(scene).problemEntries[0]
    expect(back.node.x).toBe(-392)
    expect(back.hitArea.x).toBe(0)
    expect(back.hitArea.width).toBe(110)
    expect(back.node.x + back.hitArea.width).toBe(-282)
    expect(back.hitArea.contains(0, 0)).toBe(true)
    expect(back.hitArea.contains(109, 0)).toBe(true)
    expect(back.hitArea.contains(110, 0)).toBe(false)
  })

  it('P224-T-28: EN でも選択段のモード/難易度ラベルの右端オフセット (+310 / +310、右端固定) とバンド位置は JA と同じ (Issue #272)', () => {
    const scene = makeScene()
    const ints = internals(scene)
    const mainSingle = ints.entries.find(x => x.action === 'single')
    if (!mainSingle) throw new Error('シングル行が見つからない')
    tapEntry(mainSingle)
    const mode = ints.setupEntries[0]
    const difficulty = ints.setupEntries[1]
    const jaLabels = [mode.text?.text, difficulty.text?.text]
    expect(mode.text?.x).toBe(310)
    expect(difficulty.text?.x).toBe(310)
    expect(mode.text?.anchor.x).toBe(1)
    expect(difficulty.text?.anchor.x).toBe(1)
    setLanguage('en')
    scene.refreshLanguage()
    // 文言は英語へ差し替わるが、右端オフセットとバンド位置は不変
    // (#272 の再発防止: EN の語でも右端が setupRightX からずれないこと)。
    expect(mode.text?.text).not.toBe(jaLabels[0])
    expect(difficulty.text?.text).not.toBe(jaLabels[1])
    expect(mode.text?.x).toBe(310)
    expect(difficulty.text?.x).toBe(310)
    expect(mode.text?.anchor.x).toBe(1)
    expect(mode.node.x).toBe(82)
    expect(difficulty.node.x).toBe(82)
  })

  it('P223-T-29: 言語切替で人数行のラベルが新言語セットへ差し替わり、右端アンカー位置 (node.x=392) と判定は変わらない', () => {
    const scene = makeScene()
    openProblem(scene)
    const single = playerEntry(scene, 'single')
    const battle = playerEntry(scene, 'battle')
    expect(single.label).toBe('シングル')
    expect(battle.label).toBe('バトル')
    const before = {
      x: single.node.x,
      hitX: single.hitArea.x,
      hitW: single.hitArea.width,
    }
    setLanguage('en')
    scene.refreshLanguage()
    expect(single.label).toBe('SINGLE')
    expect(battle.label).toBe('BATTLE')
    expect(single.node.x).toBe(before.x)
    expect(single.node.x).toBe(392)
    expect(single.hitArea.x).toBe(before.hitX)
    expect(single.hitArea.width).toBe(before.hitW)
    expect(single.sprite?.anchor.x).toBe(1)
    expect(single.sprite?.anchor.y).toBe(0.5)
  })

  it('P224-T-34: hover 中に言語切替しても例外なく下線が追随し console error が出ない', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const scene = makeScene()
      const ints = internals(scene)
      const mainSingle = ints.entries.find(x => x.action === 'single')
      if (!mainSingle) throw new Error('シングル行が見つからない')
      tapEntry(mainSingle)
      const mode = ints.setupEntries[0]
      mode.node.emit('pointerover', {} as FederatedPointerEvent)
      expect(mode.hovered).toBe(true)
      setLanguage('en')
      expect(() => scene.refreshLanguage()).not.toThrow()
      expect(mode.hovered).toBe(true)
      expect(() => {
        scene.update(50)
        scene.update(50)
        scene.update(50)
      }).not.toThrow()
      // 下線は hover 行へ追随してフェードインする。
      expect(ints.underline.alpha).toBeGreaterThan(0.4)
      expect(errSpy).not.toHaveBeenCalled()
    } finally {
      errSpy.mockRestore()
    }
  })

  it('P224-T-31: portrait↔landscape 往復 2 回でも Title / Options / Result の右端・下端アンカーが初回値に復帰する', () => {
    const title = makeScene()
    const tInts = internals(title)
    const options = new OptionsScene({ onBack: () => undefined })
    const result = new ResultScene({
      kind: 'gameover',
      score: 10,
      onRestart: () => undefined,
      onTitle: () => undefined,
      now: () => 0,
    })
    try {
      const oInts = options as unknown as {
        soundRow: { text: Text } | null
        languageRow: { text: Text } | null
        backRow: { text: Text } | null
      }
      const rInts = result as unknown as {
        rows: { kind: string; node: import('pixi.js').Container }[]
      }
      const snapshot = () => ({
        setupX: tInts.setupEntries[0].node.x,
        backX: tInts.problemEntries[0].node.x,
        backY: tInts.problemEntries[0].node.y,
        playerX: tInts.problemPlayerEntries[0].node.x,
        soundX: oInts.soundRow?.text.x,
        langX: oInts.languageRow?.text.x,
        optBackX: oInts.backRow?.text.x,
        resultNodeX: rInts.rows.map(r => r.node.x),
        resultNodeY: rInts.rows.map(r => r.node.y),
      })
      const initial = snapshot()
      // Result は Issue #228 の操作行: node.x = [392] (右端)、
      // node.y = [267] (landscape)。Issue #235 で右下スタックは
      // もう一度 のみになった (タイトルへは左上の BackButton)。
      expect(initial.resultNodeX).toEqual([392])
      expect(initial.resultNodeY).toEqual([267])
      for (let i = 0; i < 2; i++) {
        title.applyLayout(420, 740)
        options.applyLayout(420, 740)
        result.applyLayout('portrait')
        title.applyLayout(800, 650)
        options.applyLayout(800, 650)
        result.applyLayout('landscape')
      }
      expect(snapshot()).toEqual(initial)
    } finally {
      options.destroy()
      result.destroy()
    }
  })

  it('P223-T-35: form 到達後にタイトル再入場を模す (resetProblemPhaseOnEnter) と段は problem のまま phase が players に戻り、人数行が可視・パネル前提が null に戻る', () => {
    const onStageChange = vi.fn()
    const scene = makeScene(onStageChange)
    openProblem(scene)
    tapEntry(playerEntry(scene, 'battle'))
    expect(scene.getProblemPhase()).toBe('form')
    expect(
      problemPanelModeFor(
        'title',
        scene.getStage(),
        false,
        scene.getProblemPhase()
      )
    ).toBe('problem')
    scene.resetProblemPhaseOnEnter()
    // 段保持 (Issue #187 の既存挙動) のまま、フェーズだけが戻る。
    expect(scene.getStage()).toBe('problem')
    expect(scene.getProblemPhase()).toBe('players')
    const ints = internals(scene)
    for (const e of ints.problemPlayerEntries) {
      expect(e.node.visible).toBe(true)
    }
    for (const e of ints.problemEntries) expect(e.node.visible).toBe(true)
    // パネルは出ない前提が成立する (players フェーズは人数行だけ)。
    expect(
      problemPanelModeFor(
        'title',
        scene.getStage(),
        false,
        scene.getProblemPhase()
      )
    ).toBeNull()
    // パネル表示同期 (main の syncProblemPanelMode) が追随できるよう
    // onStageChange が通知される (開く 1 回 + form 遷移 1 回 + 本リセット 1 回)。
    expect(onStageChange).toHaveBeenCalledTimes(3)
  })

  it('P223-T-36: タイトル再入場で phase が players に戻っても getProblemPlayers() は最後の選択を保持する', () => {
    const scene = makeScene()
    openProblem(scene)
    tapEntry(playerEntry(scene, 'battle'))
    expect(scene.getProblemPlayers()).toBe('battle')
    scene.resetProblemPhaseOnEnter()
    expect(scene.getProblemPhase()).toBe('players')
    expect(scene.getProblemPlayers()).toBe('battle')
  })

  it('P223-T-37: 問題段の「もどる」ラベルは辞書 (back) 経由で、言語切替で EN では BACK に差し替わり JA へ戻る', () => {
    const scene = makeScene()
    const back = internals(scene).problemEntries[0]
    expect(back.label).toBe('もどる')
    expect(back.text?.text).toBe('もどる')
    setLanguage('en')
    scene.refreshLanguage()
    expect(back.label).toBe('BACK')
    expect(back.text?.text).toBe('BACK')
    setLanguage('ja')
    scene.refreshLanguage()
    expect(back.label).toBe('もどる')
    expect(back.text?.text).toBe('もどる')
  })
})

// ----------------------------------------------------------------------
// Issue #226 の新規ピン: 「はじめる」の右端フラッシュ
// ----------------------------------------------------------------------

describe('TitleScene 「はじめる」右寄せ (Issue #226 新規ピン)', () => {
  interface EntryShape226 {
    label: string
    node: import('pixi.js').Container
    text: Text | null
  }
  interface Internals226 {
    entries: EntryShape226[]
    setupEntries: EntryShape226[]
    continueEntry: EntryShape226 | null
  }
  const internals226 = (s: TitleScene): Internals226 =>
    s as unknown as Internals226

  // text.width の計測には TC-201 と同じ決定的スタブが要る。
  let savedCanvasRenderingContext2D: unknown
  function stubCanvasTextMetrics(): void {
    savedCanvasRenderingContext2D = (globalThis as Record<string, unknown>)
      .CanvasRenderingContext2D
    ;(globalThis as Record<string, unknown>).CanvasRenderingContext2D = class {}
    const ctx = {
      font: '',
      letterSpacing: '0px',
      textLetterSpacing: '0px',
      measureText: (text: string) => {
        const width = [...text].length * 20
        return {
          width,
          actualBoundingBoxLeft: 0,
          actualBoundingBoxRight: width,
          actualBoundingBoxAscent: 20,
          actualBoundingBoxDescent: 0,
        }
      },
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() => ctx) as never
    )
  }

  beforeEach(() => {
    stubCanvasTextMetrics()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    if (savedCanvasRenderingContext2D === undefined) {
      delete (globalThis as Record<string, unknown>).CanvasRenderingContext2D
    } else {
      ;(globalThis as Record<string, unknown>).CanvasRenderingContext2D =
        savedCanvasRenderingContext2D
    }
  })

  const scenes: TitleScene[] = []
  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
  })

  function makeScene226(): {
    scene: TitleScene
    started: { kind: string; mode: string; difficulty: string }[]
  } {
    const started: { kind: string; mode: string; difficulty: string }[] = []
    const scene = new TitleScene(
      () => undefined,
      null,
      (kind, selection) =>
        started.push({
          kind,
          mode: selection.mode,
          difficulty: selection.difficulty,
        })
    )
    scenes.push(scene)
    return { scene, started }
  }

  function tapEntry(entry: EntryShape226): void {
    entry.node.emit('pointertap', {} as FederatedPointerEvent)
  }

  function entryByLabel(scene: TitleScene, label: string): EntryShape226 {
    const t = internals226(scene)
    const all = [
      ...t.entries,
      ...t.setupEntries,
      ...(t.continueEntry ? [t.continueEntry] : []),
    ]
    const e = all.find(x => x.label === label)
    if (!e) throw new Error(`メニュー行「${label}」が見つからない`)
    return e
  }

  function startEntry(scene: TitleScene): EntryShape226 {
    const e = internals226(scene).setupEntries[2]
    if (!e?.text) throw new Error('「はじめる」行が見つからない')
    return e
  }

  function glyphRightEdge(entry: EntryShape226): number {
    const text = entry.text
    if (!text) throw new Error('text が無い')
    return entry.node.x + text.x - text.anchor.x * text.width + text.width
  }

  it('N226-T-01: 「はじめる」の右端は両サイズで setupRightX にフラッシュし、語の循環でも動かない', () => {
    const { scene } = makeScene226()
    tapEntry(entryByLabel(scene, 'シングル'))
    expect(scene.getStage()).toBe('setup')
    const start = startEntry(scene)
    const text = start.text as Text
    // landscape (フォールバック表示): node.x = 392 − 310 = 82、右端 = 392。
    expect(text.anchor.x).toBe(1)
    expect(text.anchor.y).toBe(0.5)
    expect(text.x).toBe(310)
    expect(start.node.x).toBe(82)
    expect(start.node.x).toBe(titleLayout(800, 650).setupRightX - 310)
    expect(glyphRightEdge(start)).toBe(392)
    expect(glyphRightEdge(start)).toBe(titleLayout(800, 650).setupRightX)
    // モード / 難易度の語を循環させても右端は動かない。
    tapEntry(internals226(scene).setupEntries[0])
    tapEntry(internals226(scene).setupEntries[1])
    expect(glyphRightEdge(start)).toBe(392)
    expect(start.node.x).toBe(82)
    expect(text.x).toBe(310)
    // portrait: node.x = 202 − 310 = −108、右端 = 202。
    scene.applyLayout(420, 740)
    expect(start.node.x).toBe(-108)
    expect(start.node.x).toBe(titleLayout(420, 740).setupRightX - 310)
    expect(text.x).toBe(310)
    expect(glyphRightEdge(start)).toBe(202)
    expect(glyphRightEdge(start)).toBe(titleLayout(420, 740).setupRightX)
  })

  it('N226-T-02: 右寄せした「はじめる」Text のタップで開始がちょうど 1 回発火する', () => {
    const { scene, started } = makeScene226()
    tapEntry(entryByLabel(scene, 'シングル'))
    expect(scene.getStage()).toBe('setup')
    tapEntry(startEntry(scene))
    expect(started).toEqual([
      { kind: 'single', mode: 'timeAttack', difficulty: 'easy' },
    ])
  })
})

describe('TitleScene の BEST 読み出し (Issue #45)', () => {
  let keyboard: KeyboardManager
  let unsub: (() => void) | null = null
  const scenes: TitleScene[] = []

  beforeEach(() => {
    localStorage.clear()
    keyboard = new KeyboardManager()
    keyboard.attach(window)
  })

  afterEach(() => {
    unsub?.()
    unsub = null
    keyboard.detach()
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
    localStorage.clear()
  })

  function makeScene(): TitleScene {
    const scene = new TitleScene(() => undefined)
    scenes.push(scene)
    unsub = scene.attachInputs(keyboard)
    return scene
  }

  function fire(key: string): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    )
  }

  /**
   * 配置ピン (T45-T02 / T45-T08) 専用の決定的なテキスト計測スタブ。
   *
   * jsdom には Canvas 2D が無いため、PIXI のテキスト計測
   * (CanvasTextMetrics) が text.width を読むと例外になる。右端揃えの
   * 検証にはラベル幅・数字幅の計測が要るため、その 2 テストだけが
   * TC-201 / TC-226 と同じ流儀 (1 字 = 20px) のスタブを被せ、
   * 終わったら必ず外す。他の T45 テストは被せない (計測できない
   * 環境での構築・表示が壊れないことも従来通りそちらで守る)。
   */
  let savedCanvasRenderingContext2D: unknown
  function stubCanvasTextMetrics(): void {
    savedCanvasRenderingContext2D = (globalThis as Record<string, unknown>)
      .CanvasRenderingContext2D
    ;(globalThis as Record<string, unknown>).CanvasRenderingContext2D = class {}
    const ctx = {
      font: '',
      letterSpacing: '0px',
      textLetterSpacing: '0px',
      measureText: (text: string) => {
        const width = [...text].length * 20
        return {
          width,
          actualBoundingBoxLeft: 0,
          actualBoundingBoxRight: width,
          actualBoundingBoxAscent: 20,
          actualBoundingBoxDescent: 0,
        }
      },
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() => ctx) as never
    )
  }
  function restoreCanvasTextMetrics(): void {
    vi.restoreAllMocks()
    if (savedCanvasRenderingContext2D === undefined) {
      delete (globalThis as Record<string, unknown>).CanvasRenderingContext2D
    } else {
      ;(globalThis as Record<string, unknown>).CanvasRenderingContext2D =
        savedCanvasRenderingContext2D
    }
  }

  it('T45-T01: 記録ありではメイン段で BEST 読み出しが見え、数字列は formatScoreDigits(記録) と一致する', () => {
    localStorage.setItem(HIGH_SCORE_STORAGE_KEY, '12345')
    const scene = makeScene()
    expect(scene.getStage()).toBe('main')
    expect(scene.isBestReadoutVisible).toBe(true)
    expect(scene.bestReadout.visible).toBe(true)
    expect(scene.getBestScoreDigits()).toBe(formatScoreDigits(12345))
    expect(scene.getBestScoreDigits()).toBe('012345')
  })

  it('T45-T02: BEST 読み出しの配置は titleBestReadoutPosition (メニュー右端揃え・スタック先頭行のすぐ上) (Issue #307)', () => {
    localStorage.setItem(HIGH_SCORE_STORAGE_KEY, '100')
    stubCanvasTextMetrics()
    try {
      const scene = makeScene()
      scene.applyLayout(800, 650)
      const layout = titleLayout(800, 650)
      const anchor = titleBestReadoutPosition(layout, false)
      // アンカー自体の手計算ピン (layout.test.ts TC-45-L-01 と同じ絶対値):
      // セーブなし landscape では rightX = 392、centerY = 87 − 60 = 27。
      expect(anchor).toEqual({ rightX: 392, centerY: 27 })

      // シーン側の合成: コンテナの右端 = ラベル + 間隔 + 数字列 の
      // 全幅ぶん右端から左へ置かれ、その右端が anchor.rightX に一致する。
      const readout = scene.bestReadout
      const parts = readout.children as unknown as {
        x: number
        width: number
      }[]
      expect(parts.length).toBe(2)
      const [label, digits] = parts
      const totalWidth = label.width + TITLE_BEST_LABEL_GAP_PX + digits.width
      expect(digits.x).toBeCloseTo(label.width + TITLE_BEST_LABEL_GAP_PX, 10)
      expect(readout.x).toBeCloseTo(anchor.rightX - totalWidth, 10)
      expect(readout.x + totalWidth).toBeCloseTo(anchor.rightX, 10)
      // 縦: コンテナ上端 = 中心 y − グリフ高さの半分。
      expect(readout.y).toBe(anchor.centerY - TITLE_BEST_GLYPH_HEIGHT_PX / 2)
      expect(readout.y).toBe(27 - TITLE_BEST_GLYPH_HEIGHT_PX / 2)
    } finally {
      restoreCanvasTextMetrics()
    }
  })

  it('T45-T08: setContinueAvailable(true) で BEST 読み出しはちょうど 1 ピッチ (menuLineHeight) 上へ移り、false で元の位置に戻る (Issue #307)', () => {
    localStorage.setItem(HIGH_SCORE_STORAGE_KEY, '100')
    stubCanvasTextMetrics()
    try {
      const scene = makeScene()
      scene.applyLayout(800, 650)
      const layout = titleLayout(800, 650)
      // 記録あり・セーブなしの初期位置 (先頭行「シングル」のすぐ上)。
      const yBefore = scene.bestReadout.y
      expect(yBefore).toBe(
        titleBestReadoutPosition(layout, false).centerY -
          TITLE_BEST_GLYPH_HEIGHT_PX / 2
      )
      // 「つづきから」が先頭行になると、読み出しはちょうど
      // 1 ピッチ分だけ上へ移る。
      scene.setContinueAvailable(true)
      expect(scene.bestReadout.y).toBe(yBefore - layout.menuLineHeight)
      expect(scene.bestReadout.y).toBe(
        titleBestReadoutPosition(layout, true).centerY -
          TITLE_BEST_GLYPH_HEIGHT_PX / 2
      )
      // 戻すと元の位置へ完全復帰する。
      scene.setContinueAvailable(false)
      expect(scene.bestReadout.y).toBe(yBefore)
    } finally {
      restoreCanvasTextMetrics()
    }
  })

  it('T45-T03: 記録なし (未設定 / 0) ではメイン段でも読み出しは隠れる', () => {
    const unset = makeScene()
    expect(unset.isBestReadoutVisible).toBe(false)
    expect(unset.bestReadout.visible).toBe(false)
    expect(unset.getBestScoreDigits()).toBe(formatScoreDigits(0))

    localStorage.setItem(HIGH_SCORE_STORAGE_KEY, '0')
    const zero = makeScene()
    expect(zero.isBestReadoutVisible).toBe(false)
    expect(zero.bestReadout.visible).toBe(false)
  })

  it('T45-T04: 選択段・問題段では記録があっても読み出しは隠れる', () => {
    localStorage.setItem(HIGH_SCORE_STORAGE_KEY, '9999')
    const scene = makeScene()
    expect(scene.isBestReadoutVisible).toBe(true)

    fire('1')
    expect(scene.getStage()).toBe('setup')
    expect(scene.isBestReadoutVisible).toBe(false)
    expect(scene.bestReadout.visible).toBe(false)

    fire('Escape')
    expect(scene.getStage()).toBe('main')
    expect(scene.isBestReadoutVisible).toBe(true)

    fire('3')
    expect(scene.getStage()).toBe('problem')
    expect(scene.isBestReadoutVisible).toBe(false)
    expect(scene.bestReadout.visible).toBe(false)
  })

  it('T45-T05: 保存値が変わってメイン段へ戻ると読み直され、新しい値が出る', () => {
    localStorage.setItem(HIGH_SCORE_STORAGE_KEY, '100')
    const scene = makeScene()
    expect(scene.getBestScoreDigits()).toBe('000100')

    // ラン中に記録が更新された想定で保存値を差し替え、段を往復する。
    localStorage.setItem(HIGH_SCORE_STORAGE_KEY, '777')
    fire('1')
    expect(scene.getStage()).toBe('setup')
    fire('Escape')
    expect(scene.getStage()).toBe('main')
    expect(scene.isBestReadoutVisible).toBe(true)
    expect(scene.getBestScoreDigits()).toBe(formatScoreDigits(777))
    expect(scene.getBestScoreDigits()).toBe('000777')
  })

  it('T45-T06: refreshLanguage でも読み直される (言語不変の早期 return より前に再読込される)', () => {
    localStorage.setItem(HIGH_SCORE_STORAGE_KEY, '100')
    const scene = makeScene()
    expect(scene.getBestScoreDigits()).toBe('000100')

    localStorage.setItem(HIGH_SCORE_STORAGE_KEY, '4242')
    scene.refreshLanguage()
    expect(scene.getBestScoreDigits()).toBe('004242')
    expect(scene.isBestReadoutVisible).toBe(true)
  })

  it('T45-T07: child 内訳に BEST 読み出し 1 件が含まれる (T112-22 の 13→14 更新の独立検証)', () => {
    const scene = makeScene()
    // 内訳: 下線 1 + メイン段 4 + 選択段 4 + 問題段 1 +
    // 問題段の人数行 2 (Issue #223) + つづきから 1 +
    // BEST 読み出し 1 (Issue #45) + あそびかた行 1 (Issue #365) = 15。
    expect(scene.children.length).toBe(15)
    expect(scene.children).toContain(scene.bestReadout)
  })
})

/**
 * あそびかた入口行 (Issue #365) の段表示・遷移・追随の固定。
 *
 * テクスチャ未読み込み (全て null) の jsdom 環境で、行ノードの
 * 成立・表示可否・タップ発火・レイアウト追随だけを守る
 * (実テクスチャ経路の幅は TitleScene.assets.test.ts 側)。
 */
describe('TitleScene のあそびかた入口行 (Issue #365)', () => {
  let keyboard: KeyboardManager
  let scene: TitleScene
  let selected: TitleAction[]
  let unsub: () => void

  interface HowtoInternals {
    howtoEntry: {
      action: string
      label: string
      node: import('pixi.js').Container
      sprite: import('pixi.js').Sprite | null
      hitArea: Rectangle
      centerY: number
      hovered: boolean
    } | null
    problemPlayerEntries: {
      action: string
      node: import('pixi.js').Container
    }[]
    underline: Graphics
  }
  const internals = (s: TitleScene): HowtoInternals =>
    s as unknown as HowtoInternals
  const howto = (s: TitleScene): NonNullable<HowtoInternals['howtoEntry']> => {
    const e = internals(s).howtoEntry
    if (!e) throw new Error('あそびかた入口行が見つからない')
    return e
  }

  beforeEach(() => {
    selected = []
    scene = new TitleScene(action => selected.push(action))
    keyboard = new KeyboardManager()
    keyboard.attach(window)
    unsub = scene.attachInputs(keyboard)
  })

  afterEach(() => {
    unsub()
    keyboard.detach()
    if (!scene.destroyed) scene.destroy()
  })

  function fire(key: string): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    )
  }

  it('TC365-T20: あそびかた行はメイン段でのみ表示され、選択段・問題段 (players / form 両フェーズ) では隠れる', () => {
    expect(scene.getStage()).toBe('main')
    expect(howto(scene).node.visible).toBe(true)

    fire('1') // シングルの選択段へ
    expect(scene.getStage()).toBe('setup')
    expect(howto(scene).node.visible).toBe(false)
    fire('Escape')
    expect(scene.getStage()).toBe('main')
    expect(howto(scene).node.visible).toBe(true)

    fire('3') // 問題段 (players フェーズ) へ
    expect(scene.getStage()).toBe('problem')
    expect(scene.getProblemPhase()).toBe('players')
    expect(howto(scene).node.visible).toBe(false)

    // 人数行タップで form フェーズへ進んでも隠れたまま。
    internals(scene).problemPlayerEntries[0].node.emit(
      'pointertap',
      {} as FederatedPointerEvent
    )
    expect(scene.getProblemPhase()).toBe('form')
    expect(howto(scene).node.visible).toBe(false)
  })

  it('TC365-T21: メイン段であそびかた行をタップすると onSelect("howto") がちょうど 1 回だけ発火し、段はメインのまま、他の開始系は発火しない', () => {
    howto(scene).node.emit('pointertap', {} as FederatedPointerEvent)
    expect(selected).toEqual(['howto'])
    expect(scene.getStage()).toBe('main')
  })

  it('TC365-T22: setContinueAvailable の動的切替 (両方向) で あそびかた行の centerY が先頭行基準で即時追随する', () => {
    // 既定 landscape: セーブなし −3 / あり −63 (layout.test.ts の導出ピン)。
    expect(howto(scene).centerY).toBe(-3)
    expect(howto(scene).node.y).toBe(-3)
    scene.setContinueAvailable(true)
    expect(howto(scene).centerY).toBe(-63)
    expect(howto(scene).node.y).toBe(-63)
    scene.setContinueAvailable(false)
    expect(howto(scene).centerY).toBe(-3)
    expect(howto(scene).node.y).toBe(-3)
  })

  it('TC365-T23: リサイズ往復 (800×650 → 420×740 → 800×650) で centerY とタップ幅が往復する', () => {
    expect(howto(scene).centerY).toBe(-3)
    scene.applyLayout(420, 740)
    expect(howto(scene).centerY).toBe(32)
    expect(howto(scene).node.y).toBe(32)
    // テクスチャ null 環境では実効表示幅 0 のため、タップ幅は下限 320。
    expect(howto(scene).hitArea.width).toBe(320)
    scene.applyLayout(800, 650)
    expect(howto(scene).centerY).toBe(-3)
    expect(howto(scene).node.y).toBe(-3)
    expect(howto(scene).hitArea.width).toBe(320)
  })

  it('TC365-T24: 言語切替 ja→en→ja で あそびかた行のラベルが往復し、タップ幅 320 は不変 (テクスチャ往復は assets テスト側 TC365-A24)', () => {
    expect(howto(scene).label).toBe('あそびかた')
    setLanguage('en')
    scene.refreshLanguage()
    expect(howto(scene).label).toBe('HOW TO PLAY')
    expect(howto(scene).hitArea.width).toBe(320)
    setLanguage('ja')
    scene.refreshLanguage()
    expect(howto(scene).label).toBe('あそびかた')
    expect(howto(scene).hitArea.width).toBe(320)
  })

  it('TC365-T25: hover で あそびかた行の tint が変わり下線対象になり、pointerout で tint・下線とも復帰する', () => {
    const entry = howto(scene)
    if (!entry.sprite) throw new Error('画像行でない')
    expect(entry.sprite.tint).toBe(0xffffff)
    entry.node.emit('pointerover', {} as FederatedPointerEvent)
    expect(entry.hovered).toBe(true)
    expect(entry.sprite.tint).toBe(0x9fe6ff)
    // 下線は update() が hovered を見て追随させる (alpha → 0.85 へ漸近)。
    for (let i = 0; i < 20; i++) scene.update(100)
    expect(internals(scene).underline.alpha).toBeCloseTo(0.85, 3)
    entry.node.emit('pointerout', {} as FederatedPointerEvent)
    expect(entry.hovered).toBe(false)
    expect(entry.sprite.tint).toBe(0xffffff)
    for (let i = 0; i < 20; i++) scene.update(100)
    expect(internals(scene).underline.alpha).toBeCloseTo(0, 3)
  })

  it('TC365-T26: キーボード全コマンドをメイン段起点で一巡しても onSelect("howto") は発火しない (負特性: あそびかた行にキー割当ては無い現状仕様)', () => {
    // メイン段で無反応なコマンド群。
    for (const key of [
      'ArrowLeft',
      'ArrowRight',
      'ArrowDown',
      'ArrowUp',
      'z',
      'x',
      'p',
      'r',
      'm',
      '7',
      '6',
      '9',
      '8',
      'Escape',
      'c', // つづきから無しでは無反応
    ]) {
      fire(key)
    }
    expect(scene.getStage()).toBe('main')
    fire('4') // options は従来通り発火する (対照)
    expect(selected).toEqual(['options'])
    fire('3') // 問題段へ
    fire('1') // 人数選択 → form フェーズ
    fire('Escape') // players へ戻る
    fire('Escape') // メイン段へ戻る
    fire('1') // 選択段へ
    fire('2') // 難易度循環
    fire('Enter') // シングル開始
    fire(' ') // 選択段へ (confirm)
    fire('Escape') // メイン段へ戻る
    fire('2') // バトル選択段へ
    fire('Enter') // バトル開始
    expect(selected).toEqual(['options', 'single', 'battle'])
    expect(selected).not.toContain('howto')
    expect(scene.getStage()).toBe('main')
  })
})
