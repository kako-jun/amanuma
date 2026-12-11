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
  type FederatedPointerEvent,
} from 'pixi.js'
import { GAME_MODE_LABELS, TitleScene, type TitleAction } from './TitleScene'
import { OptionsScene } from './OptionsScene'
import { KeyboardManager } from '../input/KeyboardManager'
import { VIEW_H } from './layout'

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

  it('2 キーで "versus" の選択段へ進む (Issue #108)', () => {
    fire('2')
    expect(selected).toEqual([])
    expect(scene.getStage()).toBe('setup')
    expect(scene.getPendingKind()).toBe('versus')
    fire('Enter')
    expect(selected).toEqual(['versus'])
  })

  it('Escape で "exit" が選択される', () => {
    fire('Escape')
    expect(selected).toEqual(['exit'])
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

  it('3 キーで "options" が選択される (Issue #85)', () => {
    fire('3')
    expect(selected).toEqual(['options'])
  })

  it('未対応キーは発火しない', () => {
    fire('a')
    fire('4')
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
    expect(selected).toEqual(['single', 'versus', 'exit'])
  })

  function menuText(label: string): Text {
    const t = scene.children.find(c => c instanceof Text && c.text === label)
    if (!t) throw new Error(`メニュー行「${label}」が見つからない`)
    return t as Text
  }

  it('TC-T-01: 「設定」行の pointertap で onSelect("options") が 1 回呼ばれる (Issue #85)', () => {
    menuText('設定').emit('pointertap', {} as FederatedPointerEvent)
    expect(selected).toEqual(['options'])
  })

  it('TC-T-04: unsubscribe 後は 3 キーが発火しない (Issue #85)', () => {
    unsub()
    fire('3')
    expect(selected).toEqual([])
  })

  it('TC-T-05: メニュー 4 項目の並び順とラベルが シングル／対戦／設定／終了 の順 (Issue #85)', () => {
    // Issue #108: 選択段の行も同じ y に重なるため、表示中の行だけを見る。
    const labels = scene.children
      .filter((c): c is Text => c instanceof Text && c.y >= 186 && c.visible)
      .sort((a, b) => a.y - b.y)
      .map(c => c.text)
    expect(labels).toEqual(['シングル', '対戦', '設定', '終了'])
  })

  it('TC-T-06: 「設定」行 hitArea の境界は上端を含み下端を含まず、境界は下の行に帰属する (Issue #85)', () => {
    // pixi.js Rectangle.contains の仕様: 左上端を含む / 右下端を含まない。
    // メニュー行間は 42、hitArea は中心 ±21 (Rectangle(-110, -21, 220, 42))。
    const optionsArea = menuText('設定').hitArea
    const versusArea = menuText('対戦').hitArea
    const exitArea = menuText('終了').hitArea
    if (!optionsArea || !versusArea || !exitArea) {
      throw new Error('hitArea が未設定')
    }
    // 「設定」行: 中心 y=270 → 全体 y ∈ [249, 291)。
    expect(optionsArea.contains(0, -21)).toBe(true) // 上端 (全体 y=249) は含む
    expect(optionsArea.contains(0, 21)).toBe(false) // 下端 (全体 y=291) は含まない
    // 全体 y=249 は「対戦」行 (中心 228) の下端でもあるが、そちらには属さない。
    expect(versusArea.contains(0, 21)).toBe(false)
    // 全体 y=291 は「終了」行 (中心 312) の上端としてそちらに属する。
    expect(exitArea.contains(0, -21)).toBe(true)
    // 横方向も同じ規則: 左端 (-110) を含み右端 (110) を含まない。
    expect(optionsArea.contains(-110, 0)).toBe(true)
    expect(optionsArea.contains(110, 0)).toBe(false)
  })

  it('TC-T-06b: 「終了」行 hitArea の下端は画面半分を超える (現行挙動の固定、Issue #85)', () => {
    // 「終了」行は中心 y=312 + 半高 21 = 333 まで届き、画面下端 (中心原点で
    // VIEW_H/2 = 325) を 8px 超える。現行挙動として固定するに留める。
    const exitArea = menuText('終了').hitArea
    if (!exitArea) throw new Error('hitArea が未設定')
    expect(312 + 21).toBeGreaterThan(VIEW_H / 2)
    expect(exitArea.contains(0, 20)).toBe(true) // 全体 y=332 (画面外) でも含む
  })

  it('TC-T-07: hover で「設定」行のみ hover スタイルに切り替わり pointerout で戻る (Issue #85)', () => {
    const options = menuText('設定')
    const single = menuText('シングル')
    const baseStyle = options.style

    options.emit('pointerover', {} as FederatedPointerEvent)
    expect(options.style).not.toBe(baseStyle)
    expect(single.style).not.toBe(options.style) // 他行は base のまま

    // hover スタイルは全行で共有される単一オブジェクト (シングル行 hover 時と同一)。
    const hoverStyle = options.style
    options.emit('pointerout', {} as FederatedPointerEvent)
    expect(options.style).toBe(baseStyle)
    single.emit('pointerover', {} as FederatedPointerEvent)
    expect(single.style).toBe(hoverStyle)
    single.emit('pointerout', {} as FederatedPointerEvent)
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

  function menuText(label: string): Text {
    const t = scene.children.find(c => c instanceof Text && c.text === label)
    if (!t) throw new Error(`メニュー行「${label}」が見つからない`)
    return t as Text
  }

  function tap(label: string): void {
    menuText(label).emit('pointertap', {} as FederatedPointerEvent)
  }

  it('DEF-03 (旧 TM-01): 既定の選択は タイムアタック / やさしい で、モード行ラベルもその表示になり、シングル開始にそのまま渡る', () => {
    expect(scene.getSelection()).toEqual({
      mode: 'timeAttack',
      difficulty: 'easy',
    })
    tap('シングル')
    expect(scene.getStage()).toBe('setup')
    expect(menuText('モード：タイムアタック').visible).toBe(true)
    tap('はじめる')
    expect(started).toEqual([
      { kind: 'single', mode: 'timeAttack', difficulty: 'easy' },
    ])
  })

  it('MODE-01: GAME_MODE_LABELS のキーはちょうど [timeAttack, scoreAttack] で、ラベルは タイムアタック / スコアアタック (お題 は無い)', () => {
    expect(Object.keys(GAME_MODE_LABELS)).toEqual([
      'timeAttack',
      'scoreAttack',
    ])
    expect(GAME_MODE_LABELS.timeAttack).toBe('タイムアタック')
    expect(GAME_MODE_LABELS.scoreAttack).toBe('スコアアタック')
    expect(Object.values(GAME_MODE_LABELS)).not.toContain('お題')
  })

  it('MODE-02 (旧 TM-02): モード行のタップは周期 2 で タイムアタック→スコアアタック→タイムアタック… と循環し、「モード：お題」は決して現れない', () => {
    tap('対戦')
    const allTexts = (): string[] =>
      scene.children
        .filter((c): c is Text => c instanceof Text)
        .map(c => c.text)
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
      { kind: 'versus', mode: 'timeAttack', difficulty: 'easy' },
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
    expect(menuText('シングル').visible).toBe(false)
    expect(menuText('はじめる').visible).toBe(true)
    expect(menuText('モード：タイムアタック').visible).toBe(true)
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

  function textOf(scene: TitleScene, label: string): Text {
    const t = scene.children.find(c => c instanceof Text && c.text === label)
    if (!t) throw new Error(`メニュー行「${label}」が見つからない`)
    return t as Text
  }

  function tap(scene: TitleScene, label: string): void {
    textOf(scene, label).emit('pointertap', {} as FederatedPointerEvent)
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

  it('TD108-SEL-03: もどるで選択が保持され、対戦の選択段にも引き継がれる', () => {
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

    tap(scene, '対戦')
    expect(scene.getStage()).toBe('setup')
    expect(scene.getPendingKind()).toBe('versus')
    expect(scene.getSelection()).toEqual({
      mode: 'scoreAttack',
      difficulty: 'hard',
    })

    tap(scene, 'はじめる')
    expect(started).toEqual([
      { kind: 'versus', mode: 'scoreAttack', difficulty: 'hard' },
    ])
  })

  it('DIFF-01 (旧 TD108-SEL-01): 2 モード × 3 難易度 × 2 種別 (12 通り) の開始マトリクスで onStartGame が正確な {kind, mode, difficulty} を受け取る', () => {
    for (const kindLabel of ['シングル', '対戦'] as const) {
      const kind = kindLabel === 'シングル' ? 'single' : 'versus'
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
    tap(scene, '対戦')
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
      setupEntries: { centerY: number; text: Text }[]
    }
    tap(scene, 'シングル')
    expect(internals.setupEntries.map(e => e.centerY)).toEqual([
      180, 226, 272, 318,
    ])
    expect(internals.setupEntries.map(e => e.text.y)).toEqual([
      180, 226, 272, 318,
    ])
    expect(internals.entries.map(e => e.centerY)).toEqual([180, 226, 272, 318])
    for (const e of internals.setupEntries) expect(e.text.visible).toBe(true)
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

  it('MODE-03 (旧 TD108-SEL-02): 選択段では 1 = モード循環 (周期 2)、2 = 難易度循環で、軸は独立し、3 / 未対応キーは何もしない', () => {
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

    // 3 / 未対応キーは選択を変えず、開始もしない。
    fire('3')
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
 * 連続適用でも壊れないこと」を守る。内部状態 (entries / bubbles /
 * underline) は private のため、テスト用に型を緩めて参照する。
 */
describe('TitleScene.applyLayout (Issue #85)', () => {
  interface EntryShape {
    text: Text
    centerY: number
    hitArea: { y: number; height: number }
  }
  interface BubbleShape {
    y: number
    g: { y: number }
  }
  interface TitleInternals {
    entries: EntryShape[]
    bubbles: BubbleShape[]
    underline: Graphics
    envSprite: unknown
    hero: unknown
    heroMask: unknown
    jpLabel: Text
    logo: Text
    waterline: Graphics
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

  /** Text.width は jsdom では canvas 計測が例外になるため固定値で差し替える。 */
  function stubWidth(text: Text, w = 120): void {
    Object.defineProperty(text, 'width', {
      configurable: true,
      get: () => w,
    })
  }

  /** 下線 Graphics に描かれた線の y (線幅 1 のため bounds 中心)。 */
  function underlineLineY(s: TitleScene): number {
    const b = internals(s).underline.getLocalBounds()
    return (b.minY + b.maxY) / 2
  }

  it('TC-85-T-10: portrait 適用で全メニュー項目の centerY / text.y が 180,226,272,318、hitArea は height 46・y −23', () => {
    const s = makeScene()
    s.applyLayout(420, 740)
    const { entries } = internals(s)
    expect(entries.map(e => e.centerY)).toEqual([180, 226, 272, 318])
    expect(entries.map(e => e.text.y)).toEqual([180, 226, 272, 318])
    for (const e of entries) {
      expect(e.hitArea.height).toBe(46)
      expect(e.hitArea.y).toBe(-23)
    }
  })

  it('TC-85-T-11: landscape→portrait→landscape の往復で全項目の y・hitArea が初期値に完全復帰する', () => {
    const s = makeScene()
    s.applyLayout(420, 740)
    s.applyLayout(800, 650)
    const { entries } = internals(s)
    entries.forEach((e, i) => {
      expect(e.centerY).toBe(186 + i * 42)
      expect(e.text.y).toBe(186 + i * 42)
      expect(e.hitArea.height).toBe(42)
      expect(e.hitArea.y).toBe(-21)
    })
  })

  it('TC-85-T-12: update() で泡を動かした後に portrait を適用しても、各泡の相対位置 (y−top)/(bottom−top) が保存される', () => {
    const s = makeScene()
    s.update(50) // 泡を実際に動かしてから適用する (生成直後の整列状態ではない)
    const { bubbles } = internals(s)
    const LANDSCAPE_TOP = -64
    const LANDSCAPE_BOTTOM = 162
    const before = bubbles.map(
      b => (b.y - LANDSCAPE_TOP) / (LANDSCAPE_BOTTOM - LANDSCAPE_TOP)
    )
    s.applyLayout(420, 740)
    const PORTRAIT_TOP = -138
    const PORTRAIT_BOTTOM = 116
    bubbles.forEach((b, i) => {
      const after = (b.y - PORTRAIT_TOP) / (PORTRAIT_BOTTOM - PORTRAIT_TOP)
      expect(after).toBeCloseTo(before[i], 10)
      expect(b.g.y).toBe(b.y) // 表示オブジェクトにも反映されている
    })
  })

  it('TC-85-T-13: portrait→landscape の往復後も泡の相対位置が保存される', () => {
    const s = makeScene()
    s.applyLayout(420, 740)
    const { bubbles } = internals(s)
    const PORTRAIT_TOP = -138
    const PORTRAIT_BOTTOM = 116
    const before = bubbles.map(
      b => (b.y - PORTRAIT_TOP) / (PORTRAIT_BOTTOM - PORTRAIT_TOP)
    )
    s.applyLayout(800, 650)
    const LANDSCAPE_TOP = -64
    const LANDSCAPE_BOTTOM = 162
    bubbles.forEach((b, i) => {
      const after = (b.y - LANDSCAPE_TOP) / (LANDSCAPE_BOTTOM - LANDSCAPE_TOP)
      expect(after).toBeCloseTo(before[i], 10)
    })
  })

  it('TC-85-T-14: applyLayout(420, 740) の連続適用は冪等で、要素の二重追加もない', () => {
    const s = makeScene()
    s.applyLayout(420, 740)
    const { entries, bubbles } = internals(s)
    const snapshot = {
      centers: entries.map(e => e.centerY),
      bubbleYs: bubbles.map(b => b.y),
      childCount: s.children.length,
    }
    s.applyLayout(420, 740)
    expect(entries.map(e => e.centerY)).toEqual(snapshot.centers)
    expect(bubbles.map(b => b.y)).toEqual(snapshot.bubbleYs)
    expect(s.children.length).toBe(snapshot.childCount)
  })

  it('TC-85-T-15: hover 中に applyLayout しても、次回 update() で下線が新しい centerY+17 に描かれる', () => {
    const s = makeScene()
    const { entries } = internals(s)
    const entry = entries[2] // 「設定」: landscape 中心 270 → portrait 272
    stubWidth(entry.text)
    entry.text.emit('pointerover', {} as FederatedPointerEvent)
    s.applyLayout(420, 740)
    s.update(16)
    expect(underlineLineY(s)).toBeCloseTo(272 + 17, 5)
  })

  it('TC-85-T-16: env / hero テクスチャ null 環境で applyLayout(420, 740) が例外なく完了する', () => {
    const s = makeScene()
    // テスト環境では plates のテクスチャは未生成 (前提条件の明示)。
    expect(internals(s).envSprite).toBeNull()
    expect(internals(s).hero).toBeNull()
    expect(() => s.applyLayout(420, 740)).not.toThrow()
    expect(internals(s).entries.map(e => e.centerY)).toEqual([
      180, 226, 272, 318,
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
    expect(entries.map(e => e.centerY)).toEqual([180, 226, 272, 318])
    // 泡も portrait 範囲 [-138, 116] の中へ写っている。
    for (const b of internals(s).bubbles) {
      expect(b.y).toBeGreaterThanOrEqual(-138)
      expect(b.y).toBeLessThanOrEqual(116)
    }
  })

  it('TC-99-T-01: portrait 適用でロゴ組がシーンへ反映される — jpLabel.y=−318、logo.y=−258、水面ラインは waterlineY=−212 に描かれる (Issue #99)', () => {
    const s = makeScene()
    s.applyLayout(420, 740)
    const t = internals(s)
    expect(t.jpLabel.y).toBe(-318)
    expect(t.logo.y).toBe(-258)
    // 水面ライン Graphics のローカル bounds から線の位置を読む。
    // 本線は waterlineY=−212 (線幅 1) だが、ライン右端の泡の輪 2 つ
    // (中心 y = −212−3・半径 4.5 / 中心 y = −212−10・半径 2.4、いずれも
    // 線幅 1) が線より上下へ広がるため、bounds は
    // minY = −212 − 10 − 2.4 − 0.5 = −224.9、maxY = −212 − 3 + 4.5 + 0.5 = −210
    // になる。この 2 値が同時に立つのは線が −212 のときだけである。
    const b = t.waterline.getLocalBounds()
    expect(b.minY).toBeCloseTo(-224.9, 5)
    expect(b.maxY).toBeCloseTo(-210, 5)
    // 横方向も本線の両端 (−168 ± 線幅/2) と右端の輪 (194 + 2.4 + 0.5) で決まる。
    expect(b.minX).toBeCloseTo(-168.5, 5)
    expect(b.maxX).toBeCloseTo(196.9, 5)
  })

  it('TC-99-T-02: 非標準寸法 (800×700) ではロゴ組だけが −25 ずれ、メニュー・hitArea・泡は 800×650 の状態から不変 (Issue #99)', () => {
    const s = makeScene()
    const t = internals(s)
    // 前提: 生成直後は 800×650 の配置。
    expect(t.jpLabel.y).toBe(-252)
    expect(t.logo.y).toBe(-192)
    const bubbleYsBefore = t.bubbles.map(b => b.y)

    s.applyLayout(800, 700)

    // ロゴ組は上端アンカーのため、viewH の +50 に追従して −25 ずれる
    // (layout 層の実値は TC-99-L-02 で固定)。
    expect(t.jpLabel.y).toBe(-277)
    expect(t.logo.y).toBe(-217)
    expect(t.jpLabel.y - -252).toBe(-25)
    expect(t.logo.y - -192).toBe(-25)
    // メニューはヒーロー下端アンカーのため不変。
    expect(t.entries.map(e => e.centerY)).toEqual([186, 228, 270, 312])
    expect(t.entries.map(e => e.text.y)).toEqual([186, 228, 270, 312])
    for (const e of t.entries) {
      expect(e.hitArea.height).toBe(42)
      expect(e.hitArea.y).toBe(-21)
    }
    // 泡の範囲も landscape 同士で同一のため、各泡の y は不変。
    t.bubbles.forEach((b, i) => {
      expect(b.y).toBeCloseTo(bubbleYsBefore[i], 10)
      expect(b.g.y).toBe(b.y)
    })
  })

  it('TC-99-T-03: 800×650 → 800×700 → 800×650 の往復で全て完全復帰し、800×700 の二重適用は冪等 (Issue #99)', () => {
    const s = makeScene()
    const t = internals(s)
    const snap = () => ({
      jpLabelY: t.jpLabel.y,
      logoY: t.logo.y,
      centers: t.entries.map(e => e.centerY),
      textYs: t.entries.map(e => e.text.y),
      hitYs: t.entries.map(e => e.hitArea.y),
      hitHeights: t.entries.map(e => e.hitArea.height),
      bubbleYs: t.bubbles.map(b => b.y),
    })
    const initial = snap()

    s.applyLayout(800, 700)
    const mid = snap()
    expect(mid.jpLabelY).toBe(-277)
    s.applyLayout(800, 700) // 二重適用
    const mid2 = snap()
    expect(mid2.jpLabelY).toBe(mid.jpLabelY)
    expect(mid2.logoY).toBe(mid.logoY)
    expect(mid2.centers).toEqual(mid.centers)
    expect(mid2.textYs).toEqual(mid.textYs)
    expect(mid2.hitYs).toEqual(mid.hitYs)
    expect(mid2.hitHeights).toEqual(mid.hitHeights)
    mid2.bubbleYs.forEach((y, i) => expect(y).toBeCloseTo(mid.bubbleYs[i], 10))

    s.applyLayout(800, 650)
    const back = snap()
    expect(back.jpLabelY).toBe(initial.jpLabelY)
    expect(back.logoY).toBe(initial.logoY)
    expect(back.centers).toEqual(initial.centers)
    expect(back.textYs).toEqual(initial.textYs)
    expect(back.hitYs).toEqual(initial.hitYs)
    expect(back.hitHeights).toEqual(initial.hitHeights)
    back.bubbleYs.forEach((y, i) =>
      expect(y).toBeCloseTo(initial.bubbleYs[i], 10)
    )
  })
})

/**
 * シーン独立性と cover / hero 追随 (Issue #85 観点 E)。
 *
 * TC-85-X-02 / X-03: 実テクスチャは plates モジュール内部の private 変数で、
 * 差し替え手段が公開されていないため単体テストからは注入できない。
 * 代わりに applyLayout が参照する private フィールド (envSprite / hero /
 * heroMask) へ寸法を持つスタブを差し込み、applyLayout の cover 計算と
 * hero 追随そのものを検証する (実テクスチャでの見た目は実機確認の範囲)。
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
      backRow: { centerY: number }
    }

    // 先に Options (landscape)、後から Title (portrait) の順で適用。
    options.applyLayout(800, 650)
    title.applyLayout(420, 740)
    expect(titleEntries.map(e => e.centerY)).toEqual([180, 226, 272, 318])
    expect(opt.heading.y).toBe(-110)
    expect(opt.soundRow.centerY).toBe(0)
    expect(opt.backRow.centerY).toBe(64)

    // 逆順 (Title を先に landscape、Options を後に portrait) でも独立。
    title.applyLayout(800, 650)
    options.applyLayout(420, 740)
    expect(titleEntries.map(e => e.centerY)).toEqual([186, 228, 270, 312])
    expect(opt.heading.y).toBe(-216)
    expect(opt.soundRow.centerY).toBe(-32)
    expect(opt.backRow.centerY).toBe(48)
  })

  it('TC-85-X-02: envSprite の cover スケールは portrait で max(420/texW, 740/texH) になりフレーム全体を覆う', () => {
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
    ;(title as unknown as { envSprite: unknown }).envSprite = fakeEnv
    title.applyLayout(420, 740)
    const scale = applied[applied.length - 1]
    expect(scale).toBe(Math.max(420 / 200, 740 / 100))
    expect(scale).toBeCloseTo(7.4, 10)
    // cover の担保: 拡大後のテクスチャがフレームの両辺以上を覆う。
    expect(200 * scale).toBeGreaterThanOrEqual(420)
    expect(100 * scale).toBeGreaterThanOrEqual(740)
  })

  it('TC-85-X-03: hero / heroMask が portrait で heroHeight 320 に追随し、マスクとヒーローの中心 y (−30) が一致する', () => {
    const title = new TitleScene(() => {})
    scenes.push(title)
    const heroScales: number[] = []
    const fakeHero = {
      texture: { width: 100, height: 200 },
      y: 0,
      scale: {
        set: (s: number) => {
          heroScales.push(s)
        },
      },
    }
    const fakeMask = { y: 0, width: 0, height: 0 }
    const internals = title as unknown as {
      hero: unknown
      heroMask: unknown
    }
    internals.hero = fakeHero
    internals.heroMask = fakeMask
    title.applyLayout(420, 740)
    // heroHeight 320 / テクスチャ高 200 = 1.6 倍。
    expect(heroScales[heroScales.length - 1]).toBeCloseTo(320 / 200, 10)
    expect(fakeHero.y).toBe(-30)
    expect(fakeMask.y).toBe(-30)
    expect(fakeMask.y).toBe(fakeHero.y)
    expect(fakeMask.height).toBeCloseTo(320 * 1.05, 10)
    expect(fakeMask.width).toBeCloseTo(100 * (320 / 200) * 1.08, 10)
  })

  it('TC-99-X-04: cover の律速辺が反転する — 正方形テクスチャでは 420×740 で縦辺律速 (7.4)、1000×650 で横辺律速 (10)。800×700 でも hero は 292/texH・中心 y 30 を保つ (Issue #99)', () => {
    const title = new TitleScene(() => {})
    scenes.push(title)
    const envApplied: number[] = []
    const fakeEnv = {
      texture: { width: 100, height: 100 },
      scale: {
        set: (s: number) => {
          envApplied.push(s)
        },
      },
    }
    ;(title as unknown as { envSprite: unknown }).envSprite = fakeEnv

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

    // hero は寸法ではなく構図 (landscape) で決まるため、800×700 でも
    // heroHeight 292 のまま: スケール 292/texH、中心 y は hero / mask とも 30。
    const heroScales: number[] = []
    const fakeHero = {
      texture: { width: 100, height: 200 },
      y: 0,
      scale: {
        set: (s: number) => {
          heroScales.push(s)
        },
      },
    }
    const fakeMask = { y: 0, width: 0, height: 0 }
    const internals = title as unknown as {
      hero: unknown
      heroMask: unknown
    }
    internals.hero = fakeHero
    internals.heroMask = fakeMask
    title.applyLayout(800, 700)
    expect(heroScales[heroScales.length - 1]).toBeCloseTo(292 / 200, 10)
    expect(fakeHero.y).toBe(30)
    expect(fakeMask.y).toBe(30)
    expect(fakeMask.height).toBeCloseTo(292 * 1.05, 10)
    expect(fakeMask.width).toBeCloseTo(100 * (292 / 200) * 1.08, 10)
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

  function continueText(): Text {
    const t = scene.children.find(
      c => c instanceof Text && c.text === 'つづきから'
    )
    if (!t) throw new Error('「つづきから」行が見つからない')
    return t as Text
  }

  it('T133-01: 既定では「つづきから」行は非表示で、タップ / C キーでも発火しない', () => {
    expect(scene.getContinueAvailable()).toBe(false)
    expect(continueText().visible).toBe(false)
    continueText().emit('pointertap', {} as FederatedPointerEvent)
    fire('c')
    expect(continued).toBe(0)
  })

  it('T133-02: setContinueAvailable(true) で行が現れ、タップで onContinue が発火する', () => {
    scene.setContinueAvailable(true)
    expect(scene.getContinueAvailable()).toBe(true)
    expect(continueText().visible).toBe(true)
    continueText().emit('pointertap', {} as FederatedPointerEvent)
    expect(continued).toBe(1)
  })

  it('T133-03: C キーでも onContinue が発火する (キーボード経路)', () => {
    scene.setContinueAvailable(true)
    fire('c')
    expect(continued).toBe(1)
  })

  it('T133-04: 「つづきから」行はメイン段先頭の 1 行上で、メイン段 4 行の配置は不変', () => {
    scene.setContinueAvailable(true)
    // landscape: メニュー先頭 186、行ピッチ 42 → つづきからは 144。
    expect(continueText().y).toBe(144)
    const mainYs = scene.children
      .filter(
        (c): c is Text =>
          c instanceof Text &&
          ['シングル', '対戦', '設定', '終了'].includes(c.text)
      )
      .map(c => c.y)
      .sort((a, b) => a - b)
    expect(mainYs).toEqual([186, 228, 270, 312])
    // portrait でも同じ規則 (先頭 180、ピッチ 46 → 134)。
    scene.applyLayout(420, 740)
    expect(continueText().y).toBe(134)
  })

  it('T133-05: 選択段では「つづきから」行は隠れ、メイン段へ戻ると再び現れる', () => {
    scene.setContinueAvailable(true)
    fire('1') // シングルの選択段へ
    expect(scene.getStage()).toBe('setup')
    expect(continueText().visible).toBe(false)
    fire('Escape') // メイン段へもどる
    expect(scene.getStage()).toBe('main')
    expect(continueText().visible).toBe(true)
  })

  it('T133-06: setContinueAvailable(false) で行が消え、発火もしなくなる', () => {
    scene.setContinueAvailable(true)
    scene.setContinueAvailable(false)
    expect(continueText().visible).toBe(false)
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
 * - 候補がある状態で通常開始 (シングル / 対戦) すると、候補ではなく
 *   選択段で選んだラン設定で onStartGame が発火すること (TC133-04)。
 * - 候補行がシングル / 対戦どちらの選択段でも隠れ、もどるで戻ること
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

  function textOf(scene: TitleScene, label: string): Text {
    const t = scene.children.find(c => c instanceof Text && c.text === label)
    if (!t) throw new Error(`メニュー行「${label}」が見つからない`)
    return t as Text
  }

  function tap(scene: TitleScene, label: string): void {
    textOf(scene, label).emit('pointertap', {} as FederatedPointerEvent)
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
    expect(textOf(scene, 'つづきから').visible).toBe(true)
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

  it('TC133-04: 候補があっても通常開始は選択段のラン設定で発火し、候補は消費されない (シングル / 対戦)', () => {
    const single = makeScene()
    single.scene.setContinueAvailable(true)
    tap(single.scene, 'シングル')
    tap(single.scene, MODE_LABEL[single.scene.getSelection().mode])
    tap(
      single.scene,
      DIFFICULTY_LABEL[single.scene.getSelection().difficulty]
    )
    tap(single.scene, 'はじめる')
    expect(single.rec.started).toEqual([
      { kind: 'single', mode: 'scoreAttack', difficulty: 'normal' },
    ])
    expect(single.rec.continued).toBe(0)
    expect(single.rec.selected).toEqual([])

    const versus = makeScene()
    versus.scene.setContinueAvailable(true)
    tap(versus.scene, '対戦')
    tap(versus.scene, 'はじめる')
    expect(versus.rec.started).toEqual([
      { kind: 'versus', mode: 'timeAttack', difficulty: 'easy' },
    ])
    expect(versus.rec.continued).toBe(0)
    expect(versus.rec.selected).toEqual([])
  })

  it('TC133-05: 候補行はシングル / 対戦どちらの選択段でも隠れ、「もどる」でメイン段に戻ると再び現れる', () => {
    const { scene } = makeScene()
    scene.setContinueAvailable(true)
    expect(textOf(scene, 'つづきから').visible).toBe(true)

    tap(scene, 'シングル')
    expect(scene.getStage()).toBe('setup')
    expect(scene.getPendingKind()).toBe('single')
    expect(textOf(scene, 'つづきから').visible).toBe(false)
    tap(scene, 'もどる')
    expect(scene.getStage()).toBe('main')
    expect(textOf(scene, 'つづきから').visible).toBe(true)

    tap(scene, '対戦')
    expect(scene.getStage()).toBe('setup')
    expect(scene.getPendingKind()).toBe('versus')
    expect(textOf(scene, 'つづきから').visible).toBe(false)
    tap(scene, 'もどる')
    expect(scene.getStage()).toBe('main')
    expect(textOf(scene, 'つづきから').visible).toBe(true)
  })

  it('TC133-09: 候補があっても Enter / 1 / 2 / 3 は従来通りで、つづきからは C (大文字) のみ', () => {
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
    expect(scene.getPendingKind()).toBe('versus')
    expect(rec.continued).toBe(0)
    fire('Escape')

    fire('3')
    expect(rec.selected).toEqual(['options'])
    expect(rec.continued).toBe(0)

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

  it('TC133-11: 候補行の hitArea は隣接行と重ならず、既存 4 行の配置も変わらない (landscape / portrait)', () => {
    const { scene } = makeScene()
    scene.setContinueAvailable(true)

    // 行の当たり判定の全体 y 範囲 [上端, 下端) を返す。
    const rangeOf = (label: string): [number, number] => {
      const t = textOf(scene, label)
      const ha = t.hitArea as Rectangle | null
      if (!ha) throw new Error(`「${label}」の hitArea が未設定`)
      return [t.y + ha.y, t.y + ha.y + ha.height]
    }
    const labels = ['つづきから', 'シングル', '対戦', '設定', '終了']

    // landscape: 候補 [123,165)、シングル [165,207) — 接するが重ならない。
    expect(rangeOf('つづきから')).toEqual([123, 165])
    expect(rangeOf('シングル')).toEqual([165, 207])
    const landRanges = labels.map(rangeOf)
    for (let i = 1; i < landRanges.length; i++) {
      expect(landRanges[i][0]).toBeGreaterThanOrEqual(landRanges[i - 1][1])
    }

    // portrait: 行ピッチ 46 でも同じ規則 (候補 [111,157)、シングル [157,203))。
    scene.applyLayout(420, 740)
    expect(rangeOf('つづきから')).toEqual([111, 157])
    expect(rangeOf('シングル')).toEqual([157, 203])
    const portRanges = labels.map(rangeOf)
    for (let i = 1; i < portRanges.length; i++) {
      expect(portRanges[i][0]).toBeGreaterThanOrEqual(portRanges[i - 1][1])
    }
  })
})
