/**
 * TitleScene のプレート実テクスチャ経路のテスト (Issue #112 / #113)。
 *
 * 通常の TitleScene.test.ts はテクスチャ未読み込み (全て null) の jsdom
 * 環境で構造とフォールバックを固定する。ここでは plates モジュールを
 * モックし、言語 × 項目ごとに別個体のセンチネルテクスチャを返すことで、
 * 「テクスチャがある場合」の配線 (背景スプライト / ロゴ / メニュー画像行)
 * を固定する。
 *
 * モックは importOriginal の spread が必須: layout.ts が plates から
 * 定数 (BEAKER_INNER 等) を import するため、丸ごと差し替えると壊れる。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  Graphics,
  Sprite,
  Texture,
  TextureSource,
  type FederatedPointerEvent,
} from 'pixi.js'

type MenuKind =
  | 'continue'
  | 'single'
  | 'battle'
  | 'problem'
  | 'options'
  | 'howto'
type Lang = 'ja' | 'en'
type MenuTexMap = Record<Lang, Record<MenuKind, Texture>>

/** モックとテスト本体で共有する可変状態 (vi.hoisted)。 */
const h = vi.hoisted(() => ({
  /** センチネル本体 (モック factory が生成して格納する)。 */
  roomTex: null as Texture | null,
  wideTex: null as Texture | null,
  logoTex: null as Texture | null,
  menuTex: null as MenuTexMap | null,
  /** getter が実際に返す値 (テストごとに差し替え可能)。 */
  room: null as Texture | null,
  wide: null as Texture | null,
  logo: null as Texture | null,
  menu: null as MenuTexMap | null,
  menuCalls: [] as string[],
  beakerCalls: 0,
  envCalls: 0,
  /** 「はじめる」画像のセンチネル (Issue #228)。 */
  startTex: null as Record<Lang, Texture> | null,
  start: null as Record<Lang, Texture> | null,
  startCalls: [] as string[],
  /** 設定画面見出し画像のセンチネル (Issue #257 / 英語のみ #262、実寸 1368×308)。 */
  settingsTex: null as Texture | null,
  settings: null as Texture | null,
  settingsCalls: [] as string[],
}))

vi.mock('../assets/plates', async importOriginal => {
  const pixi = await import('pixi.js')
  const mk = (width: number, height: number): Texture =>
    new pixi.Texture({
      source: new pixi.TextureSource({ width, height }),
    })
  const roomTex = mk(1600, 1200)
  // 横長プレートのセンチネル (Issue #111)。縦長 (4:3) とアスペクトが
  // 異なる寸法にし、cover スケールで向きの取り違えを検出できるようにする。
  const wideTex = mk(1920, 1200)
  const logoTex = mk(3104, 296)
  const menuTex: MenuTexMap = {
    ja: {
      continue: mk(640, 200),
      single: mk(608, 220),
      battle: mk(420, 200),
      problem: mk(352, 214),
      options: mk(400, 200),
      // Issue #365: 実 PNG (title-menu-ja-howto.png) の実寸に合わせる。
      howto: mk(736, 216),
    },
    en: {
      continue: mk(620, 190),
      single: mk(558, 195),
      battle: mk(560, 195),
      // Issue #319: 実 PNG (title-menu-en-problem.png) の実寸に合わせる
      // (PROBLEM 716×195 → CHALLENGE 852×195)。
      problem: mk(852, 195),
      options: mk(600, 195),
      // Issue #365: 実 PNG (title-menu-en-howto.png) の実寸に合わせる。
      howto: mk(955, 195),
    },
  }
  const startTex: Record<Lang, Texture> = {
    ja: mk(440, 200),
    en: mk(500, 200),
  }
  const settingsTex: Texture = mk(1368, 308)
  h.settingsTex = settingsTex
  h.settings = settingsTex
  h.roomTex = roomTex
  h.wideTex = wideTex
  h.logoTex = logoTex
  h.menuTex = menuTex
  h.startTex = startTex
  h.start = startTex
  h.room = roomTex
  h.wide = wideTex
  h.logo = logoTex
  h.menu = menuTex
  const original = await importOriginal<typeof import('../assets/plates')>()
  return {
    ...original,
    // 実 getter の契約 (向き選択 + もう一方へのフォールバック) を再現する。
    // フォールバック自体の固定は plates.test.ts 側が担う。
    getTitleRoomTexture: (
      orientation: 'portrait' | 'landscape' = 'portrait'
    ) =>
      orientation === 'landscape' ? (h.wide ?? h.room) : (h.room ?? h.wide),
    getTitleLogoTexture: () => h.logo,
    getTitleMenuTexture: (lang: Lang, kind: MenuKind) => {
      h.menuCalls.push(`${lang}:${kind}`)
      return h.menu ? h.menu[lang][kind] : null
    },
    getSetupStartTexture: (lang: Lang) => {
      h.startCalls.push(lang)
      return h.start ? h.start[lang] : null
    },
    getSettingsHeadingTexture: () => {
      h.settingsCalls.push('called')
      return h.settings ?? null
    },
    getBeakerTexture: () => {
      h.beakerCalls++
      return null
    },
    getEnvTexture: () => {
      h.envCalls++
      return null
    },
  }
})

import { TitleScene } from './TitleScene'
import { OptionsScene } from './OptionsScene'
import { coverScaleForView, titleLayout } from './layout'
import {
  SETUP_START_INK,
  TITLE_MENU_INK,
  menuInkInsetPx,
  setupStartInkShiftPx,
  titleMenuInkShiftPx,
  type TitleMenuKind,
} from '../assets/plates'

interface EntryShape {
  action: string
  label: string
  node: import('pixi.js').Container
  sprite: Sprite | null
  displayWidth: number
  displayHeight: number
  centerY: number
  spriteRightOffsetPx: number
  hitArea: import('pixi.js').Rectangle
}
interface Internals {
  entries: EntryShape[]
  setupEntries: EntryShape[]
  problemPlayerEntries: EntryShape[]
  continueEntry: EntryShape | null
  howtoEntry: EntryShape | null
  underline: Graphics
  bgSprite: Sprite | null
  logoSprite: Sprite | null
  grade: Graphics | null
  language: string
}
const internals = (s: TitleScene): Internals => s as unknown as Internals

describe('TitleScene (モック済みプレート, Issue #112)', () => {
  const scenes: TitleScene[] = []

  beforeEach(() => {
    localStorage.clear()
    h.room = h.roomTex
    h.wide = h.wideTex
    h.logo = h.logoTex
    h.menu = h.menuTex
    h.menuCalls = []
    h.beakerCalls = 0
    h.envCalls = 0
    h.start = h.startTex
    h.startCalls = []
    h.settings = h.settingsTex
    h.settingsCalls = []
  })

  afterEach(() => {
    localStorage.clear()
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
  })

  function makeScene(
    onSelect: (action: string) => void = () => undefined
  ): TitleScene {
    const scene = new TitleScene(action => onSelect(action))
    scenes.push(scene)
    return scene
  }

  it('T112-01: 背景プレートがあると bgSprite が先頭 child になり、直後に grade が続く。ビーカー / 環境テクスチャは引かない', () => {
    const scene = makeScene()
    const t = internals(scene)
    expect(t.bgSprite).not.toBeNull()
    // 初期レイアウトは横長 (800×650) のため、構築時点の背景は
    // 横長プレートから始まる (Issue #111)。
    expect(t.bgSprite!.texture).toBe(h.wideTex)
    expect(t.bgSprite!.anchor.x).toBe(0.5)
    expect(t.bgSprite!.anchor.y).toBe(0.5)
    // 背景は最初の child で、その直後がグレード (Graphics)。
    expect(scene.children[0]).toBe(t.bgSprite)
    expect(t.grade).not.toBeNull()
    expect(scene.children[1]).toBe(t.grade)
    expect(scene.children[1]).toBeInstanceOf(Graphics)
    // 旧ヒーロービーカー / 盤面背景のテクスチャは構築時に一切引かない。
    expect(h.beakerCalls).toBe(0)
    expect(h.envCalls).toBe(0)
  })

  it('T112-02 (センチネル側): 子スプライトのテクスチャは title 系センチネルだけであり、素性不明のテクスチャは混ざらない', () => {
    const scene = makeScene()
    const allowed = new Set<Texture>([
      h.roomTex!,
      h.wideTex!,
      h.logoTex!,
      ...Object.values(h.menuTex!.ja),
      ...Object.values(h.menuTex!.en),
      ...Object.values(h.startTex!),
      Texture.EMPTY,
    ])
    const sprites: Sprite[] = []
    const walk = (node: import('pixi.js').Container): void => {
      for (const child of node.children) {
        if (child instanceof Sprite) sprites.push(child)
        walk(child as import('pixi.js').Container)
      }
    }
    walk(scene)
    // 背景 + ロゴ + メニュー画像行 (4 + つづきから 1) が見つかる。
    expect(sprites.length).toBeGreaterThanOrEqual(6)
    for (const sprite of sprites) {
      expect(allowed.has(sprite.texture)).toBe(true)
    }
  })

  it('T112-04: ロゴは言語によらず同一テクスチャで、左上 (0,0) アンカー、landscape で (-380, -305)・幅 600 に配置される', () => {
    localStorage.setItem('amanuma:lang', 'ja')
    const jaScene = makeScene()
    localStorage.setItem('amanuma:lang', 'en')
    const enScene = makeScene()

    const jaLogo = internals(jaScene).logoSprite
    const enLogo = internals(enScene).logoSprite
    expect(jaLogo).not.toBeNull()
    expect(enLogo).not.toBeNull()
    // 言語が違ってもロゴテクスチャは同一オブジェクト (言語引数を持たない)。
    expect(jaLogo!.texture).toBe(h.logoTex)
    expect(enLogo!.texture).toBe(h.logoTex)
    expect(jaLogo!.texture).toBe(enLogo!.texture)
    expect(jaLogo!.anchor.x).toBe(0)
    expect(jaLogo!.anchor.y).toBe(0)

    jaScene.applyLayout(800, 650)
    // Issue #194: スプライト左上はグリフ左上 (-380, -305) から余白 64px 分を引いた位置。
    expect(jaLogo!.x).toBeCloseTo(-380 - 64 * (600 / 2976), 10)
    expect(jaLogo!.y).toBeCloseTo(-305 - 64 * (600 / 2976), 10)
    expect(jaLogo!.scale.x).toBeCloseTo(600 / 2976, 10)
  })

  it('T112-08: メニュー画像は言語 × 項目のペアで引かれ、表示幅は画像比 × menuImageHeight(88) で決まる', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const enScene = makeScene()
    // 構築時に en の項目が引かれる: 常設 4 + 問題段の人数行 2
    // (Issue #223、メイン段と同じ single / battle 画像を再利用) +
    // つづきから 1 + あそびかた 1 (Issue #365)。
    expect(h.menuCalls).toEqual([
      'en:single',
      'en:battle',
      'en:problem',
      'en:options',
      'en:single',
      'en:battle',
      'en:continue',
      'en:howto',
    ])
    const t = internals(enScene)
    const byAction = new Map<string, EntryShape>()
    for (const e of t.entries) byAction.set(e.action, e)
    if (t.continueEntry) byAction.set(t.continueEntry.action, t.continueEntry)
    if (t.howtoEntry) byAction.set(t.howtoEntry.action, t.howtoEntry)
    for (const kind of [
      'single',
      'battle',
      'problem',
      'options',
      'continue',
      'howto',
    ] as const) {
      const entry = byAction.get(kind)
      expect(entry).toBeDefined()
      expect(entry!.sprite).not.toBeNull()
      expect(entry!.sprite!.texture).toBe(h.menuTex!.en[kind])
    }

    enScene.applyLayout(800, 650)
    const enSingleTex = h.menuTex!.en.single
    const enSingle = byAction.get('single')!
    expect(enSingle.displayWidth).toBeCloseTo(
      enSingleTex.width * (88 / enSingleTex.height),
      10
    )

    // ja の single センチネル (608×220) とは表示幅が異なる。
    localStorage.setItem('amanuma:lang', 'ja')
    const jaScene = makeScene()
    jaScene.applyLayout(800, 650)
    const jaSingle = internals(jaScene).entries.find(
      e => e.action === 'single'
    )!
    const jaSingleTex = h.menuTex!.ja.single
    expect(jaSingle.displayWidth).toBeCloseTo(
      jaSingleTex.width * (88 / jaSingleTex.height),
      10
    )
    expect(jaSingle.displayWidth).not.toBeCloseTo(enSingle.displayWidth, 5)
  })

  it('T112-25a: 背景だけある (ロゴ / メニュー欠落) 場合も構築・レイアウト・タップが成立する', () => {
    h.logo = null
    h.menu = null
    const scene = makeScene()
    const t = internals(scene)
    expect(t.bgSprite).not.toBeNull()
    expect(t.grade).not.toBeNull()
    expect(t.logoSprite).toBeNull()
    expect(() => scene.applyLayout(420, 740)).not.toThrow()
    // メニュー画像が無くてもノードはタップでき、選択段へ進む。
    t.entries[0].node.emit('pointertap', {} as FederatedPointerEvent)
    expect(scene.getStage()).toBe('setup')
    expect(scene.getPendingKind()).toBe('single')
  })

  it('T183-A01: refreshLanguage で ja→en の実テクスチャと表示幅がメイン段 + つづきから全行で差し替わり、順序と centerY は不変 (Issue #183)', () => {
    const scene = makeScene()
    const t = internals(scene)
    const all = [...t.entries, ...(t.continueEntry ? [t.continueEntry] : [])]
    const kinds = [
      'single',
      'battle',
      'problem',
      'options',
      'continue',
    ] as const
    // 前提: ja セットが載っている。
    for (const [i, kind] of kinds.entries()) {
      expect(all[i].sprite!.texture).toBe(h.menuTex!.ja[kind])
    }
    const centerYs = all.map(e => e.centerY)
    const actions = all.map(e => e.action)

    localStorage.setItem('amanuma:lang', 'en')
    scene.refreshLanguage()

    expect(internals(scene).language).toBe('en')
    for (const [i, kind] of kinds.entries()) {
      const tex = h.menuTex!.en[kind]
      expect(all[i].sprite!.texture).toBe(tex)
      expect(all[i].sprite!.visible).toBe(true)
      // 表示幅は新しいテクスチャの比 × menuImageHeight(88) で引き直される。
      expect(all[i].displayWidth).toBeCloseTo(tex.width * (88 / tex.height), 10)
    }
    expect(all.map(e => e.label)).toEqual([
      'SINGLE',
      'BATTLE',
      'CHALLENGE',
      'SETTINGS',
      'CONTINUE',
    ])
    expect(all.map(e => e.centerY)).toEqual(centerYs)
    expect(all.map(e => e.action)).toEqual(actions)
  })

  it('T183-A02: refreshLanguage で en→ja へ戻すと実テクスチャと表示幅も ja セットへ戻る (Issue #183)', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const scene = makeScene()
    const t = internals(scene)
    const all = [...t.entries, ...(t.continueEntry ? [t.continueEntry] : [])]
    const kinds = [
      'single',
      'battle',
      'problem',
      'options',
      'continue',
    ] as const
    const centerYs = all.map(e => e.centerY)

    localStorage.setItem('amanuma:lang', 'ja')
    scene.refreshLanguage()

    expect(internals(scene).language).toBe('ja')
    for (const [i, kind] of kinds.entries()) {
      const tex = h.menuTex!.ja[kind]
      expect(all[i].sprite!.texture).toBe(tex)
      expect(all[i].sprite!.visible).toBe(true)
      expect(all[i].displayWidth).toBeCloseTo(tex.width * (88 / tex.height), 10)
    }
    expect(all.map(e => e.label)).toEqual([
      'シングル',
      'バトル',
      '問題',
      '設定',
      'つづきから',
    ])
    expect(all.map(e => e.centerY)).toEqual(centerYs)
  })

  it('T183-A03: 差し替え先のテクスチャが 1 項目だけ null の場合、その行だけ Texture.EMPTY + 非表示になり、他行は差し替わり、戻すと復帰する (Issue #183)', () => {
    const scene = makeScene()
    const t = internals(scene)
    const byAction = new Map<string, EntryShape>()
    for (const e of t.entries) byAction.set(e.action, e)
    if (t.continueEntry) byAction.set(t.continueEntry.action, t.continueEntry)

    // en の battle だけテクスチャが無いセットへ差し替える。
    h.menu = {
      ja: h.menuTex!.ja,
      en: { ...h.menuTex!.en, battle: null },
    } as unknown as MenuTexMap
    localStorage.setItem('amanuma:lang', 'en')
    expect(() => scene.refreshLanguage()).not.toThrow()

    const battle = byAction.get('battle')!
    expect(battle.sprite!.texture).toBe(Texture.EMPTY)
    expect(battle.sprite!.visible).toBe(false)
    // テクスチャが無い行の表示幅は構築時 (初期値) と同じ 0 になり、
    // 前の言語 (ja) の幅は残らない。
    expect(battle.displayWidth).toBe(0)
    expect(battle.label).toBe('BATTLE')
    // 他の行は通常通り en セットへ差し替わる。
    for (const kind of ['single', 'problem', 'options', 'continue'] as const) {
      const entry = byAction.get(kind)!
      expect(entry.sprite!.texture).toBe(h.menuTex!.en[kind])
      expect(entry.sprite!.visible).toBe(true)
    }

    // ja へ戻すと battle も復帰する。
    h.menu = h.menuTex
    localStorage.setItem('amanuma:lang', 'ja')
    scene.refreshLanguage()
    expect(battle.sprite!.texture).toBe(h.menuTex!.ja.battle)
    expect(battle.sprite!.visible).toBe(true)
    // 表示幅も ja セットの比 × menuImageHeight(88) へ復帰する。
    const jaBattleTex = h.menuTex!.ja.battle
    expect(battle.displayWidth).toBeCloseTo(
      jaBattleTex.width * (88 / jaBattleTex.height),
      10
    )
    expect(battle.label).toBe('バトル')
  })

  it('QA319-11: en で problem 行のテクスチャだけ null の場合、その行だけ Texture.EMPTY + 非表示 + 表示幅・表示高さ 0 になり、他行は通常通り差し替わり、例外は出ない (Issue #319: T183-A03 の battle 行版に対応する problem 行の固定)。あわせて en の「はじめる」行テクスチャも null の場合、その行も Texture.EMPTY + 非表示 + 表示幅・表示高さ 0 にリセットされる', () => {
    const scene = makeScene()
    const t = internals(scene)
    const byAction = new Map<string, EntryShape>()
    for (const e of t.entries) byAction.set(e.action, e)
    if (t.continueEntry) byAction.set(t.continueEntry.action, t.continueEntry)

    // en の problem だけテクスチャが無いセットへ差し替える。
    h.menu = {
      ja: h.menuTex!.ja,
      en: { ...h.menuTex!.en, problem: null },
    } as unknown as MenuTexMap
    // 選択段「はじめる」行も、en のテクスチャだけ無い状態にする
    // (同じ refreshLanguage 呼び出しでゼロ化される経路を併せて固定する)。
    h.start = {
      ja: h.startTex!.ja,
      en: null,
    } as unknown as Record<Lang, Texture>
    localStorage.setItem('amanuma:lang', 'en')
    expect(() => scene.refreshLanguage()).not.toThrow()

    const problem = byAction.get('problem')!
    expect(problem.sprite!.texture).toBe(Texture.EMPTY)
    expect(problem.sprite!.visible).toBe(false)
    expect(problem.displayWidth).toBe(0)
    expect(problem.displayHeight).toBe(0)
    // QA335-05b: 欠落時の hitArea も 320 のまま (Issue #335)。
    expect(problem.hitArea.width).toBe(320)
    // ラベル (表示文言) はテクスチャ欠落でも CHALLENGE へ差し替わる。
    expect(problem.label).toBe('CHALLENGE')
    // 他の行は通常通り en セットへ差し替わる。
    for (const kind of ['single', 'battle', 'options', 'continue'] as const) {
      const entry = byAction.get(kind)!
      expect(entry.sprite!.texture).toBe(h.menuTex!.en[kind])
      expect(entry.sprite!.visible).toBe(true)
      expect(entry.displayWidth).toBeGreaterThan(0)
      expect(entry.displayHeight).toBeGreaterThan(0)
    }
    // 「はじめる」行 (setupEntries[2]) もテクスチャ欠落でゼロ化される。
    const start = t.setupEntries[2]
    expect(start.sprite!.texture).toBe(Texture.EMPTY)
    expect(start.sprite!.visible).toBe(false)
    expect(start.displayWidth).toBe(0)
    expect(start.displayHeight).toBe(0)
  })

  it('QA319-12: en の problem 行 (実寸センチネル 852×195) の表示幅は、fit cap が発動しない標準ビューで 横長 852×88/195 ≈ 384.49px / 縦長 852×84/195 ≈ 367.02px (Issue #319)', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const scene = makeScene()
    const t = internals(scene)
    const problem = t.entries.find(e => e.action === 'problem')!
    // 前提: センチネルは実 PNG の実寸 (852×195) と一致している。
    expect(problem.sprite!.texture).toBe(h.menuTex!.en.problem)
    expect(h.menuTex!.en.problem.width).toBe(852)
    expect(h.menuTex!.en.problem.height).toBe(195)

    scene.applyLayout(800, 650)
    // 横長: 高さ基準スケール 88/195 のまま (表示幅上限 800−16=784px に
    // 届かないため fit cap は発動しない)。
    expect(problem.sprite!.scale.x).toBeCloseTo(88 / 195, 10)
    expect(problem.displayWidth).toBeCloseTo(852 * (88 / 195), 10)
    expect(problem.displayWidth).toBeCloseTo(384.49, 2)

    scene.applyLayout(420, 740)
    // 縦長: 高さ基準スケール 84/195 のまま (上限 420−16=404px 未満)。
    expect(problem.sprite!.scale.x).toBeCloseTo(84 / 195, 10)
    expect(problem.displayWidth).toBeCloseTo(852 * (84 / 195), 10)
    expect(problem.displayWidth).toBeCloseTo(367.02, 2)
  })

  it('QA335-01: 全行ルールの代表行として en problem 行のタップ判定幅は表示幅へ追随する (横長 ≈384.49 / 縦長 ≈367.02、x = -width、height/y は行ピッチ通り) (Issue #337: QA319-13 の旧「判定幅は 320 のまま」ピンを置換した #335 ケースを一般ルールの代表行として維持)', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const scene = makeScene()
    const t = internals(scene)
    const problem = t.entries.find(e => e.action === 'problem')!
    // 前提: センチネルは実 PNG の実寸 (852×195) と一致している。
    expect(problem.sprite!.texture).toBe(h.menuTex!.en.problem)
    expect(h.menuTex!.en.problem.width).toBe(852)
    expect(h.menuTex!.en.problem.height).toBe(195)

    scene.applyLayout(800, 650)
    expect(titleLayout(800, 650).menuHitWidth).toBe(320)
    expect(problem.displayWidth).toBeCloseTo(852 * (88 / 195), 10)
    expect(problem.displayWidth).toBeCloseTo(384.49, 2)
    expect(problem.hitArea.width).toBeCloseTo(problem.displayWidth, 10)
    expect(problem.hitArea.width).toBeCloseTo(384.49, 2)
    expect(problem.hitArea.x).toBe(-problem.hitArea.width)
    expect(problem.hitArea.height).toBe(60)
    expect(problem.hitArea.y).toBe(-30)

    scene.applyLayout(420, 740)
    expect(titleLayout(420, 740).menuHitWidth).toBe(320)
    expect(problem.displayWidth).toBeCloseTo(852 * (84 / 195), 10)
    expect(problem.displayWidth).toBeCloseTo(367.02, 2)
    expect(problem.hitArea.width).toBeCloseTo(problem.displayWidth, 10)
    expect(problem.hitArea.width).toBeCloseTo(367.02, 2)
    expect(problem.hitArea.x).toBe(-problem.hitArea.width)
    expect(problem.hitArea.height).toBe(62)
    expect(problem.hitArea.y).toBe(-31)
  })

  it('QA319-14: ビュー幅 360 で fit cap が発動した en problem 行は displayHeight が実表示高さ ≈78.73px になり、hover 下線の y も centerY + displayHeight × 0.34 に追随する (Issue #319 レビュー追随: 幅だけでなく縦位置も実表示へ追随)', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const scene = makeScene()
    const t = internals(scene)
    const problem = t.entries.find(e => e.action === 'problem')!

    scene.applyLayout(360, 740)
    // cap 発動: scale = 344/852、表示幅 344 / 表示高さ ≈78.73
    // (portrait の menuImageHeight 84 より小さい)。
    expect(problem.sprite!.scale.x).toBeCloseTo(344 / 852, 10)
    expect(problem.displayWidth).toBeCloseTo(344, 10)
    expect(problem.displayHeight).toBeCloseTo(195 * (344 / 852), 10)
    expect(problem.displayHeight).toBeCloseTo(78.73, 2)
    expect(problem.displayHeight).toBeLessThan(84)

    // hover 下線の y は実表示高さ基準 (線幅 1 のため bounds 中心で読む)。
    problem.node.emit('pointerover', {} as FederatedPointerEvent)
    scene.update(16)
    const b = t.underline.getLocalBounds()
    expect((b.minY + b.maxY) / 2).toBeCloseTo(
      problem.centerY + problem.displayHeight * 0.34,
      5
    )
    // 従来式 (menuImageHeight 84 基準) より約 1.8px 上に来る。
    expect((b.minY + b.maxY) / 2).not.toBeCloseTo(
      problem.centerY + 84 * 0.34,
      5
    )
  })

  it('QA335-02: ja problem 行は表示幅 (≈144.75 / ≈138.17) が 320 未満のためタップ判定幅は 320 据え置きで縮小しない (Issue #337)', () => {
    const scene = makeScene()
    const t = internals(scene)
    const problem = t.entries.find(e => e.action === 'problem')!
    expect(problem.sprite!.texture).toBe(h.menuTex!.ja.problem)
    expect(h.menuTex!.ja.problem.width).toBe(352)
    expect(h.menuTex!.ja.problem.height).toBe(214)

    scene.applyLayout(800, 650)
    // 前提自体をピンする: 表示幅は 320 未満。
    expect(problem.displayWidth).toBeCloseTo(352 * (88 / 214), 10)
    expect(problem.displayWidth).toBeCloseTo(144.75, 2)
    expect(problem.displayWidth).toBeLessThan(320)
    expect(problem.hitArea.width).toBe(320)
    expect(problem.hitArea.x).toBe(-320)

    scene.applyLayout(420, 740)
    expect(problem.displayWidth).toBeCloseTo(352 * (84 / 214), 10)
    expect(problem.displayWidth).toBeCloseTo(138.17, 2)
    expect(problem.displayWidth).toBeLessThan(320)
    expect(problem.hitArea.width).toBe(320)
    expect(problem.hitArea.x).toBe(-320)
  })

  it('QA335-03: placeMenuImageEntry を通る全行 (メイン段・つづきから・問題段人数行、problem を含む) のタップ判定幅は両言語×両向きで max(320, displayWidth) の一般ルールに従う (Issue #337。限界: 素のセンチネルでは EN problem 以外の全行が表示幅 320 未満のため、旧 #335 実装 (problem だけ max) でも本ケースは通ってしまう。他行の判別は QA335-03b / 03c / 03d が担い、本ケースは一般ルールの全行走査ピン + JA・狭幅行の据え置き回帰ピンとして位置づける)', () => {
    for (const lang of ['ja', 'en'] as const) {
      localStorage.setItem('amanuma:lang', lang)
      const scene = makeScene()
      const t = internals(scene)
      // 「つづきから」行は条件付き投入のため、無いと無言で対象から
      // 落ちてしまう (Issue #335 レビュー N3)。両言語とも存在を
      // assert してから集合に入れる。
      expect(t.continueEntry, `${lang}/continueEntry`).not.toBeNull()
      const targets: EntryShape[] = [
        ...t.entries,
        t.continueEntry!,
        ...t.problemPlayerEntries,
      ]
      // 前提: 人数行はメイン段 problem とは別集合で、action は single/battle。
      expect(t.problemPlayerEntries.map(e => e.action)).toEqual([
        'single',
        'battle',
      ])
      expect(targets.length).toBeGreaterThan(0)
      for (const [w, hgt] of [
        [800, 650],
        [420, 740],
      ] as const) {
        scene.applyLayout(w, hgt)
        for (const e of targets) {
          expect(
            e.hitArea.width,
            `${lang}/${e.action} ${w}x${hgt} width`
          ).toBeCloseTo(Math.max(320, e.displayWidth), 10)
          expect(e.hitArea.x, `${lang}/${e.action} ${w}x${hgt} x`).toBe(
            -e.hitArea.width
          )
        }
      }
    }
  })

  it('QA335-03b: 表示幅 > 320 の他行 (continue に problem と同寸テクスチャを差し替え) でもタップ判定幅は表示幅へ追随し、同寸の problem 行と判定が一致する (横長 ≈384.49 / 縦長 ≈367.02) (Issue #337: #335 の「他行は 320 のまま」期待値を反転して転用。旧 #335 実装を落とす本丸ケースその 1)', () => {
    // 構築前に en.continue のテクスチャを problem センチネルと同一にする。
    h.menu = {
      ja: h.menuTex!.ja,
      en: { ...h.menuTex!.en, continue: h.menuTex!.en.problem },
    } as unknown as MenuTexMap
    localStorage.setItem('amanuma:lang', 'en')
    const scene = makeScene()
    const t = internals(scene)
    const cont = t.continueEntry!
    expect(cont).not.toBeNull()
    expect(cont.sprite!.texture).toBe(h.menuTex!.en.problem)
    const problem = t.entries.find(e => e.action === 'problem')!

    scene.applyLayout(800, 650)
    // 前提確認: continue の表示幅も 320 を超える。
    expect(cont.displayWidth).toBeCloseTo(852 * (88 / 195), 10)
    expect(cont.displayWidth).toBeCloseTo(384.49, 2)
    expect(cont.displayWidth).toBeGreaterThan(320)
    // CONTINUE でも判定幅は表示幅まで広がる。
    expect(cont.hitArea.width).toBeCloseTo(cont.displayWidth, 10)
    expect(cont.hitArea.width).toBeCloseTo(384.49, 2)
    expect(cont.hitArea.x).toBe(-cont.hitArea.width)
    // 対照: 同寸テクスチャの problem 行と判定が一致する (新仕様では差は無い)。
    expect(problem.displayWidth).toBeCloseTo(384.49, 2)
    expect(problem.hitArea.width).toBeCloseTo(384.49, 2)
    expect(problem.hitArea.x).toBe(-problem.hitArea.width)

    scene.applyLayout(420, 740)
    expect(cont.displayWidth).toBeCloseTo(852 * (84 / 195), 10)
    expect(cont.displayWidth).toBeCloseTo(367.02, 2)
    expect(cont.displayWidth).toBeGreaterThan(320)
    expect(cont.hitArea.width).toBeCloseTo(cont.displayWidth, 10)
    expect(cont.hitArea.width).toBeCloseTo(367.02, 2)
    expect(cont.hitArea.x).toBe(-cont.hitArea.width)
    expect(problem.hitArea.width).toBeCloseTo(367.02, 2)
    expect(problem.hitArea.x).toBe(-problem.hitArea.width)
  })

  it('QA335-03c: SETTINGS (options) でもタップ判定幅は表示幅へ追随する (横長 ≈384.49 / 縦長 ≈367.02) (Issue #337: 旧 #335 実装を落とす本丸ケースその 2。素の EN options センチネル 600×195 は表示幅 ≈270.77 < 320 で判別不能なため、problem と同寸テクスチャへの差し替えで判別する。実 PNG の寸法は持ち込まない)', () => {
    // 前提ピン: 素の EN options センチネルは 600×195 で、表示幅は
    // 横長でも 320 未満 — 差し替えが必要な理由自体を固定する。
    expect(h.menuTex!.en.options.width).toBe(600)
    expect(h.menuTex!.en.options.height).toBe(195)
    expect(600 * (88 / 195)).toBeCloseTo(270.77, 2)
    expect(600 * (88 / 195)).toBeLessThan(320)
    // 構築前に en.options のテクスチャを problem センチネルと同一にする。
    h.menu = {
      ja: h.menuTex!.ja,
      en: { ...h.menuTex!.en, options: h.menuTex!.en.problem },
    } as unknown as MenuTexMap
    localStorage.setItem('amanuma:lang', 'en')
    const scene = makeScene()
    const t = internals(scene)
    const options = t.entries.find(e => e.action === 'options')!
    expect(options.sprite!.texture).toBe(h.menuTex!.en.problem)

    scene.applyLayout(800, 650)
    expect(options.displayWidth).toBeCloseTo(852 * (88 / 195), 10)
    expect(options.displayWidth).toBeCloseTo(384.49, 2)
    expect(options.displayWidth).toBeGreaterThan(320)
    expect(options.hitArea.width).toBeCloseTo(options.displayWidth, 10)
    expect(options.hitArea.width).toBeCloseTo(384.49, 2)
    expect(options.hitArea.x).toBe(-options.hitArea.width)

    scene.applyLayout(420, 740)
    expect(options.displayWidth).toBeCloseTo(852 * (84 / 195), 10)
    expect(options.displayWidth).toBeCloseTo(367.02, 2)
    expect(options.displayWidth).toBeGreaterThan(320)
    expect(options.hitArea.width).toBeCloseTo(options.displayWidth, 10)
    expect(options.hitArea.width).toBeCloseTo(367.02, 2)
    expect(options.hitArea.x).toBe(-options.hitArea.width)
  })

  it('QA335-03d: 問題段の人数行でもタップ判定幅は表示幅へ追随する (Issue #337: single テクスチャを problem と同寸へ差し替えると、メイン段 single 行と人数行 single 行の双方が横長 ≈384.49 へ広がる。「メイン段だけ一般化し人数行は据え置き」の部分一般化を落とす)', () => {
    // 構築前に en.single のテクスチャを problem センチネルと同一にする。
    // 人数行とメイン段 single 行は同じテクスチャを共有するため、
    // 差し替えは両方に効く。
    h.menu = {
      ja: h.menuTex!.ja,
      en: { ...h.menuTex!.en, single: h.menuTex!.en.problem },
    } as unknown as MenuTexMap
    localStorage.setItem('amanuma:lang', 'en')
    const scene = makeScene()
    const t = internals(scene)
    const mainSingle = t.entries.find(e => e.action === 'single')!
    const playerSingle = t.problemPlayerEntries.find(
      e => e.action === 'single'
    )!
    expect(mainSingle.sprite!.texture).toBe(h.menuTex!.en.problem)
    expect(playerSingle.sprite!.texture).toBe(h.menuTex!.en.problem)

    scene.applyLayout(800, 650)
    for (const [name, e] of [
      ['main', mainSingle],
      ['players', playerSingle],
    ] as const) {
      expect(e.displayWidth, `${name}/single displayWidth`).toBeCloseTo(
        384.49,
        2
      )
      expect(e.displayWidth, `${name}/single displayWidth`).toBeGreaterThan(320)
      expect(e.hitArea.width, `${name}/single width`).toBeCloseTo(
        e.displayWidth,
        10
      )
      expect(e.hitArea.width, `${name}/single width`).toBeCloseTo(384.49, 2)
      expect(e.hitArea.x, `${name}/single x`).toBe(-e.hitArea.width)
    }
  })

  it('QA335-04: en problem 行のタップ判定幅は fit cap (ビュー幅 360 で表示幅 344) へ追随し、ビュー幅の往復でラチェットしない (Issue #337)', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const scene = makeScene()
    const t = internals(scene)
    const problem = t.entries.find(e => e.action === 'problem')!

    scene.applyLayout(360, 740)
    expect(problem.displayWidth).toBeCloseTo(344, 10)
    expect(problem.hitArea.width).toBeCloseTo(344, 10)
    expect(problem.hitArea.width).toBeCloseTo(problem.displayWidth, 10)
    expect(problem.hitArea.x).toBe(-problem.hitArea.width)

    // 往復: 各段で判定幅 = その時点の表示幅 (一度広がったら戻らない、は不可)。
    for (const [w, hgt, expected] of [
      [420, 740, 367.02],
      [800, 650, 384.49],
      [360, 740, 344],
    ] as const) {
      scene.applyLayout(w, hgt)
      expect(problem.displayWidth).toBeCloseTo(expected, 2)
      expect(problem.hitArea.width).toBeCloseTo(problem.displayWidth, 10)
      expect(problem.hitArea.width).toBeCloseTo(expected, 2)
      expect(problem.hitArea.x).toBe(-problem.hitArea.width)
    }
  })

  it('QA335-05a: テクスチャ欠落時 (h.menu = null で構築) は problem 行でもタップ判定幅 320 のまま (Issue #337)', () => {
    h.menu = null
    const scene = makeScene()
    const t = internals(scene)
    const problem = t.entries.find(e => e.action === 'problem')!
    expect(problem.sprite!.texture).toBe(Texture.EMPTY)
    expect(problem.sprite!.visible).toBe(false)
    // 注: 設計書は欠落時の displayWidth === 0 を前提とするが、本環境の
    // Texture.EMPTY は 1×1 のため placeMenuImageEntry は表示幅 88
    // (横長) を算出する (実測で確認)。#335 の本命は hitArea 側であり、
    // 前提値の相違は hitArea のピン (320) を弱めずにここへ記録する。
    for (const [w, hgt] of [
      [800, 650],
      [420, 740],
    ] as const) {
      expect(() => scene.applyLayout(w, hgt)).not.toThrow()
      expect(problem.hitArea.width).toBe(320)
      expect(problem.hitArea.x).toBe(-320)
    }
  })

  it('QA335-05c: en で表示中 (判定幅 ≈384.49) の problem 行が、problem テクスチャの無い言語セットへ refreshLanguage するとタップ判定幅は 320 へ戻る (Issue #337)', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const scene = makeScene()
    const t = internals(scene)
    const problem = t.entries.find(e => e.action === 'problem')!
    scene.applyLayout(800, 650)
    // 前提: en 表示中で判定幅は表示幅まで広がっている。
    expect(problem.displayWidth).toBeCloseTo(384.49, 2)
    expect(problem.hitArea.width).toBeCloseTo(384.49, 2)

    // ja の problem だけテクスチャが無いセットへ差し替えて言語切替する。
    h.menu = {
      ja: { ...h.menuTex!.ja, problem: null },
      en: h.menuTex!.en,
    } as unknown as MenuTexMap
    localStorage.setItem('amanuma:lang', 'ja')
    expect(() => scene.refreshLanguage()).not.toThrow()
    expect(problem.sprite!.texture).toBe(Texture.EMPTY)
    expect(problem.sprite!.visible).toBe(false)
    expect(problem.displayWidth).toBe(0)
    expect(problem.hitArea.width).toBe(320)
    expect(problem.hitArea.x).toBe(-320)
  })

  it('QA335-06: refreshLanguage 経路でもタップ判定幅は追随し、problem 行は ja→en で ≈384.49、en→ja で 320 へ戻る。追加段: en の options を problem と同寸へ差し替えると SETTINGS 行も refresh 経路で ≈384.49 へ追随し、ja 復帰で 320 へ戻る (Issue #337: 追加段が refresh 経路で旧 #335 実装を落とす)', () => {
    const scene = makeScene()
    const t = internals(scene)
    const problem = t.entries.find(e => e.action === 'problem')!
    // 構築直後 (横長・ja): 320。
    expect(problem.hitArea.width).toBe(320)
    expect(problem.hitArea.x).toBe(-320)

    localStorage.setItem('amanuma:lang', 'en')
    scene.refreshLanguage()
    expect(problem.displayWidth).toBeCloseTo(384.49, 2)
    expect(problem.hitArea.width).toBeCloseTo(problem.displayWidth, 10)
    expect(problem.hitArea.width).toBeCloseTo(384.49, 2)
    expect(problem.hitArea.x).toBe(-problem.hitArea.width)

    localStorage.setItem('amanuma:lang', 'ja')
    scene.refreshLanguage()
    expect(problem.hitArea.width).toBe(320)
    expect(problem.hitArea.x).toBe(-320)

    // 追加段 (Issue #337): en セット側の options を problem センチネルへ
    // 差し替えた h.menu (ja 側は素のまま) を用意してから en へ切替し、
    // refresh 経路でも SETTINGS 行が一般ルールに従うことを固定する。
    h.menu = {
      ja: h.menuTex!.ja,
      en: { ...h.menuTex!.en, options: h.menuTex!.en.problem },
    } as unknown as MenuTexMap
    const options = t.entries.find(e => e.action === 'options')!
    localStorage.setItem('amanuma:lang', 'en')
    scene.refreshLanguage()
    expect(options.sprite!.texture).toBe(h.menuTex!.en.problem)
    expect(options.displayWidth).toBeCloseTo(384.49, 2)
    expect(options.hitArea.width).toBeCloseTo(options.displayWidth, 10)
    expect(options.hitArea.width).toBeCloseTo(384.49, 2)
    expect(options.hitArea.x).toBe(-options.hitArea.width)

    // ja へ戻すと options は素の JA センチネル (400×200、表示幅
    // 400×88/200 = 176 < 320) に戻り、判定幅も 320 へ復帰する
    // (広がったまま残らない)。
    localStorage.setItem('amanuma:lang', 'ja')
    scene.refreshLanguage()
    expect(options.sprite!.texture).toBe(h.menuTex!.ja.options)
    expect(options.displayWidth).toBeCloseTo(400 * (88 / 200), 10)
    expect(options.displayWidth).toBeCloseTo(176, 2)
    expect(options.displayWidth).toBeLessThan(320)
    expect(options.hitArea.width).toBe(320)
    expect(options.hitArea.x).toBe(-320)
  })

  it('T112-25b: ロゴだけある (背景欠落) 場合、ロゴは左上に置かれ bgSprite / grade は null', () => {
    // 背景欠落 = 縦長・横長どちらのプレートも無い (片方だけ欠けると
    // getter のフォールバックでもう一方が返るため)。
    h.room = null
    h.wide = null
    const scene = makeScene()
    const t = internals(scene)
    expect(t.bgSprite).toBeNull()
    expect(t.grade).toBeNull()
    expect(t.logoSprite).not.toBeNull()
    scene.applyLayout(800, 650)
    // Issue #194: スプライト左上はグリフ左上 (-380, -305) から余白 64px 分を引いた位置。
    expect(t.logoSprite!.x).toBeCloseTo(-380 - 64 * (600 / 2976), 10)
    expect(t.logoSprite!.y).toBeCloseTo(-305 - 64 * (600 / 2976), 10)
  })

  it('T111-C1: 横長 applyLayout(800,650) では背景が横長プレートになり、scale は横長寸法の cover', () => {
    const scene = makeScene()
    const t = internals(scene)
    scene.applyLayout(800, 650)
    expect(t.bgSprite).not.toBeNull()
    expect(t.bgSprite!.texture).toBe(h.wideTex)
    const expected = coverScaleForView(800, 650, 1920, 1200)
    expect(t.bgSprite!.scale.x).toBeCloseTo(expected, 10)
    expect(t.bgSprite!.scale.y).toBeCloseTo(expected, 10)
  })

  it('T111-C2: 縦長 applyLayout(420,740) では背景が縦長プレートになり、scale は縦長寸法の cover', () => {
    const scene = makeScene()
    const t = internals(scene)
    scene.applyLayout(420, 740)
    expect(t.bgSprite).not.toBeNull()
    expect(t.bgSprite!.texture).toBe(h.roomTex)
    const expected = coverScaleForView(420, 740, 1600, 1200)
    expect(t.bgSprite!.scale.x).toBeCloseTo(expected, 10)
    expect(t.bgSprite!.scale.y).toBeCloseTo(expected, 10)
  })

  it('T111-C3: 同一インスタンスで 横長→縦長→横長 と切り替わるたびテクスチャが差し替わり、sprite と子数は不変', () => {
    const scene = makeScene()
    const t = internals(scene)
    const sprite = t.bgSprite!
    const childCount = scene.children.length

    scene.applyLayout(800, 650)
    expect(t.bgSprite).toBe(sprite)
    expect(sprite.texture).toBe(h.wideTex)
    expect(scene.children.length).toBe(childCount)

    scene.applyLayout(420, 740)
    expect(t.bgSprite).toBe(sprite)
    expect(sprite.texture).toBe(h.roomTex)
    expect(scene.children.length).toBe(childCount)

    scene.applyLayout(800, 650)
    expect(t.bgSprite).toBe(sprite)
    expect(sprite.texture).toBe(h.wideTex)
    expect(scene.children.length).toBe(childCount)
  })

  it('T111-C4: 横長プレート欠落時は横長レイアウトでも縦長プレートを縦長寸法の cover で敷く', () => {
    h.wide = null
    const scene = makeScene()
    const t = internals(scene)
    scene.applyLayout(800, 650)
    expect(t.bgSprite).not.toBeNull()
    expect(t.bgSprite!.texture).toBe(h.roomTex)
    const expected = coverScaleForView(800, 650, 1600, 1200)
    expect(t.bgSprite!.scale.x).toBeCloseTo(expected, 10)
    expect(t.bgSprite!.scale.y).toBeCloseTo(expected, 10)
  })

  it('T111-C5: 両プレート欠落時は bgSprite が null のまま applyLayout が例外を投げない', () => {
    h.room = null
    h.wide = null
    const scene = makeScene()
    const t = internals(scene)
    expect(t.bgSprite).toBeNull()
    expect(() => scene.applyLayout(800, 650)).not.toThrow()
    expect(() => scene.applyLayout(420, 740)).not.toThrow()
    expect(t.bgSprite).toBeNull()
  })

  it('T111-C6: 正方形 (500,500) は横長プレート、(500,501) は縦長プレートになる', () => {
    const scene = makeScene()
    const t = internals(scene)
    scene.applyLayout(500, 500)
    expect(t.bgSprite!.texture).toBe(h.wideTex)
    scene.applyLayout(500, 501)
    expect(t.bgSprite!.texture).toBe(h.roomTex)
  })

  it('N228-T-A01: 「はじめる」行は getSetupStartTexture の画像行になり、表示高さは menuImageHeight (88 L / 84 P)、hover で tint が変わり、言語切替でテクスチャと表示幅が差し替わる (Issue #228)', () => {
    const scene = makeScene()
    const t = internals(scene)
    const start = t.setupEntries[2]
    expect(start).toBeDefined()
    expect(start.sprite).not.toBeNull()
    expect(start.sprite!.texture).toBe(h.startTex!.ja)
    expect(h.startCalls).toContain('ja')
    // landscape: 表示高さ 88、表示幅は比 × 88。
    const jaTex = h.startTex!.ja
    expect(start.sprite!.scale.y).toBeCloseTo(88 / jaTex.height, 10)
    expect(jaTex.height * start.sprite!.scale.y).toBeCloseTo(88, 8)
    expect(start.displayWidth).toBeCloseTo(
      jaTex.width * (88 / jaTex.height),
      10
    )
    expect(start.sprite!.anchor.x).toBe(1)
    expect(start.sprite!.anchor.y).toBe(0.5)
    // hover で tint が淡いシアンへ、out で通常へ戻る。
    start.node.emit('pointerover', {} as FederatedPointerEvent)
    expect(start.sprite!.tint).toBe(0x9fe6ff)
    start.node.emit('pointerout', {} as FederatedPointerEvent)
    expect(start.sprite!.tint).toBe(0xffffff)
    // portrait: 「はじめる」もメイン段・人数行と同じく現在の
    // レイアウトの menuImageHeight (84) へ追随する (Issue #228)。
    scene.applyLayout(420, 740)
    expect(start.sprite!.scale.y).toBeCloseTo(84 / jaTex.height, 10)
    expect(jaTex.height * start.sprite!.scale.y).toBeCloseTo(84, 8)
    expect(start.displayWidth).toBeCloseTo(
      jaTex.width * (84 / jaTex.height),
      10
    )
    // landscape へ戻すと表示高さも 88 へ戻る。
    scene.applyLayout(800, 650)
    expect(jaTex.height * start.sprite!.scale.y).toBeCloseTo(88, 8)
    expect(start.displayWidth).toBeCloseTo(
      jaTex.width * (88 / jaTex.height),
      10
    )
    // 言語切替で en センチネルへ差し替わり、表示幅も引き直される。
    localStorage.setItem('amanuma:lang', 'en')
    scene.refreshLanguage()
    const enTex = h.startTex!.en
    expect(start.sprite!.texture).toBe(enTex)
    expect(start.displayWidth).toBeCloseTo(
      enTex.width * (88 / enTex.height),
      10
    )
  })

  it('N228-T-A02: 人数行 (シングル/バトル) の画像スケールと表示幅はメイン段の同名行と一致する (Issue #228, N9)', () => {
    const scene = makeScene()
    const t = internals(scene)
    const mainByAction = new Map(t.entries.map(e => [e.action, e]))
    expect(t.problemPlayerEntries).toHaveLength(2)
    for (const mode of ['landscape', 'portrait'] as const) {
      if (mode === 'portrait') scene.applyLayout(420, 740)
      for (const player of t.problemPlayerEntries) {
        const main = mainByAction.get(player.action)
        expect(main).toBeDefined()
        expect(player.sprite).not.toBeNull()
        expect(player.sprite!.texture).toBe(main!.sprite!.texture)
        expect(player.sprite!.scale.x).toBeCloseTo(main!.sprite!.scale.x, 12)
        expect(player.sprite!.scale.y).toBeCloseTo(main!.sprite!.scale.y, 12)
        expect(player.displayWidth).toBeCloseTo(main!.displayWidth, 10)
      }
    }
  })

  it('T257-T-A03: 設定画面の見出しは専用の settings-heading 画像になり (Issue #228 の options 画像流用は廃止)、表示高さは ResultScene と同じ 64px で幅キャップ (landscape 720 / portrait 380) 内に収まり、言語切替でも英語テクスチャのまま (Issue #257 / #262)', () => {
    const options = new OptionsScene({ onBack: () => {} })
    scenes.push(options as unknown as TitleScene)
    const heading = (options as unknown as { heading: Sprite }).heading
    expect(heading).toBeInstanceOf(Sprite)
    // メニュー画像 (options) ではなく専用見出しセンチネルが載る。
    expect(heading.texture).toBe(h.settingsTex!)
    expect(heading.texture).not.toBe(h.menuTex!.ja.options)
    expect(h.settingsCalls).toEqual(['called'])
    // landscape: scale = min(64/308, 720/1368) = 64/308 → 表示高さ 64。
    expect(heading.scale.x).toBeCloseTo(64 / 308, 12)
    expect(heading.texture.height * heading.scale.y).toBeCloseTo(64, 8)
    expect(heading.texture.width * heading.scale.x).toBeLessThan(720)
    // portrait でも高さ基準が効き (幅 ≈284.2 < 380)、表示高さは 64 のまま。
    options.applyLayout(420, 740)
    expect(heading.scale.x).toBeCloseTo(64 / 308, 12)
    expect(heading.texture.height * heading.scale.y).toBeCloseTo(64, 8)
    expect(heading.texture.width * heading.scale.x).toBeLessThan(380)
    // 言語切替 (refreshLocalizedLabels) でも同じ英語見出し画像のまま (Issue #262)。
    options.applyLayout(800, 650)
    localStorage.setItem('amanuma:lang', 'en')
    ;(
      options as unknown as { refreshLocalizedLabels: () => void }
    ).refreshLocalizedLabels()
    expect(heading.texture).toBe(h.settingsTex!)
    expect(heading.texture).not.toBe(h.menuTex!.en.options)
    expect(heading.texture.height * heading.scale.y).toBeCloseTo(64, 8)
    expect(h.settingsCalls).toEqual(['called', 'called'])
  })

  it('T111-C7: 縦長プレート欠落時は縦長レイアウトでも横長プレートを横長寸法の cover で敷く (対称フォールバック)', () => {
    h.room = null
    const scene = makeScene()
    const t = internals(scene)
    scene.applyLayout(420, 740)
    expect(t.bgSprite).not.toBeNull()
    expect(t.bgSprite!.texture).toBe(h.wideTex)
    const expected = coverScaleForView(420, 740, 1920, 1200)
    expect(t.bgSprite!.scale.x).toBeCloseTo(expected, 10)
    expect(t.bgSprite!.scale.y).toBeCloseTo(expected, 10)
  })

  // ------------------------------------------------------------------
  // Issue #365 検証ピン: あそびかた入口行のタップ幅は
  // max(menuHitWidth = 320, 実効表示幅) (Issue #337 の全行ルール)。
  // 実効表示幅の導出 (モック寸法は実 PNG 実寸):
  //   ja 736×216: landscape 736×88/216 ≈ 299.85 / portrait 736×84/216 ≈ 286.22
  //   en 955×195: landscape 955×88/195 ≈ 430.97 / portrait は fit cap
  //   (titleMenuImageMaxDisplayWidthPx(420) = 404) が効いて 404。
  // ------------------------------------------------------------------

  it('TC365-A13: あそびかた行のタップ幅は ja/landscape で下限 320 が勝つ (表示幅 ≈299.85 < 320)', () => {
    const scene = makeScene()
    const entry = internals(scene).howtoEntry!
    expect(entry).not.toBeNull()
    expect(entry.displayWidth).toBeCloseTo((736 * 88) / 216, 10)
    expect(entry.displayWidth).toBeLessThan(320)
    expect(entry.hitArea.width).toBe(320)
    expect(entry.hitArea.x).toBe(-320)
  })

  it('TC365-A14: あそびかた行のタップ幅は en/landscape で表示幅 ≈430.97 が勝つ (955×88/195 > 320)', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const scene = makeScene()
    const entry = internals(scene).howtoEntry!
    expect(entry.displayWidth).toBeCloseTo((955 * 88) / 195, 10)
    expect(entry.hitArea.width).toBeCloseTo((955 * 88) / 195, 10)
    expect(entry.hitArea.x).toBeCloseTo(-((955 * 88) / 195), 10)
  })

  it('TC365-A15: あそびかた行のタップ幅は en/portrait で fit cap 404 になり、判定左端 −202 はビュー左端 −210 の内側に収まる', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const scene = makeScene()
    scene.applyLayout(420, 740)
    const entry = internals(scene).howtoEntry!
    // 高さ基準では 955×84/195 ≈ 411.38 だが、fit cap 404 が律速する。
    expect(entry.displayWidth).toBeCloseTo(404, 10)
    expect(entry.hitArea.width).toBeCloseTo(404, 10)
    expect(entry.node.x).toBe(202)
    expect(entry.node.x + entry.hitArea.x).toBeCloseTo(-202, 10)
    expect(entry.node.x + entry.hitArea.x).toBeGreaterThanOrEqual(-210)
  })

  it('TC365-A16: あそびかた行のタップ幅は ja/portrait でも下限 320 が勝つ (表示幅 ≈286.22 < 320)', () => {
    const scene = makeScene()
    scene.applyLayout(420, 740)
    const entry = internals(scene).howtoEntry!
    expect(entry.displayWidth).toBeCloseTo((736 * 84) / 216, 10)
    expect(entry.displayWidth).toBeLessThan(320)
    expect(entry.hitArea.width).toBe(320)
  })

  it('TC365-A17: 表示幅の境界 319 / 320 / 321 に対してタップ幅は 320 / 320 / 321 (下限との max の境界ピン)', () => {
    for (const [texW, expected] of [
      [319, 320],
      [320, 320],
      [321, 321],
    ] as const) {
      const custom = new Texture({
        source: new TextureSource({ width: texW, height: 88 }),
      })
      h.menu = {
        ...h.menuTex!,
        ja: { ...h.menuTex!.ja, howto: custom },
      }
      const scene = makeScene()
      const entry = internals(scene).howtoEntry!
      // landscape の表示高 88 = テクスチャ高 88 のため scale 1 で表示幅 = texW。
      expect(entry.displayWidth, `texW=${texW}`).toBeCloseTo(texW, 10)
      expect(entry.hitArea.width, `texW=${texW}`).toBe(expected)
    }
  })

  it('TC365-A18: あそびかた行のインク右端 (インク補正込み) は両言語とも menuRightX 線 (392 − 和文引っ込み) に一致する', () => {
    for (const lang of ['ja', 'en'] as const) {
      localStorage.setItem('amanuma:lang', lang)
      const scene = makeScene()
      const entry = internals(scene).howtoEntry!
      expect(entry.node.x, lang).toBe(392)
      expect(entry.sprite!.x, lang).toBeCloseTo(
        titleMenuInkShiftPx(lang, 'howto', entry.displayHeight),
        10
      )
      const inkRight =
        entry.node.x +
        entry.sprite!.x -
        menuInkInsetPx(TITLE_MENU_INK[lang].howto, entry.displayHeight)
      expect(inkRight, lang).toBeCloseTo(
        392 - menuInkInsetPx(TITLE_MENU_INK.ja.howto, entry.displayHeight),
        8
      )
    }
  })

  it('TC365-A19: あそびかたテクスチャが null でも行ノードと幅 320 のタップ判定は成立し、スプライトは不可視で、タップで onSelect("howto") が発火する', () => {
    h.menu = {
      ja: { ...h.menuTex!.ja, howto: null as unknown as Texture },
      en: { ...h.menuTex!.en, howto: null as unknown as Texture },
    }
    const selected: string[] = []
    const scene = makeScene(a => selected.push(a))
    const entry = internals(scene).howtoEntry!
    expect(entry).not.toBeNull()
    expect(entry.sprite).not.toBeNull()
    expect(entry.sprite!.visible).toBe(false)
    expect(entry.hitArea.width).toBe(320)
    entry.node.emit('pointertap', {} as FederatedPointerEvent)
    expect(selected).toEqual(['howto'])
  })

  it('TC365-A24: 言語切替 ja→en→ja で あそびかた行のテクスチャ・表示幅・タップ幅が往復する (Issue #365 / #183 の流儀)', () => {
    const scene = makeScene()
    const entry = internals(scene).howtoEntry!
    // 前提: ja セット (736×216)。
    expect(entry.sprite!.texture).toBe(h.menuTex!.ja.howto)
    expect(entry.label).toBe('あそびかた')
    expect(entry.displayWidth).toBeCloseTo((736 * 88) / 216, 10)
    expect(entry.hitArea.width).toBe(320)

    localStorage.setItem('amanuma:lang', 'en')
    scene.refreshLanguage()
    expect(entry.sprite!.texture).toBe(h.menuTex!.en.howto)
    expect(entry.label).toBe('HOW TO PLAY')
    expect(entry.displayWidth).toBeCloseTo((955 * 88) / 195, 10)
    expect(entry.hitArea.width).toBeCloseTo((955 * 88) / 195, 10)

    localStorage.setItem('amanuma:lang', 'ja')
    scene.refreshLanguage()
    expect(entry.sprite!.texture).toBe(h.menuTex!.ja.howto)
    expect(entry.label).toBe('あそびかた')
    expect(entry.displayWidth).toBeCloseTo((736 * 88) / 216, 10)
    expect(entry.hitArea.width).toBe(320)
  })

  // ------------------------------------------------------------------
  // Issue #272 検証ピン (独立検証で追加): 画像行のインク補正ずらしが
  // シーン側 (placeMenuImageEntry / 選択段「はじめる」配置) に実際に
  // 適用されていること。menuInk.test.ts は表と純粋関数だけを固定して
  // おり、シーン側でずらしを 0 に戻しても従来テストは落ちなかった。
  // ------------------------------------------------------------------
  it('M272-A-05: メイン段・つづきから・問題段人数行・「はじめる」の sprite.x は両言語×両向きでインク補正ずらし通りになり、インク右端が言語間で一致する (許容誤差 1e-8)', () => {
    const kinds: TitleMenuKind[] = [
      'single',
      'battle',
      'problem',
      'options',
      'continue',
    ]
    // インク右端 (グローバル) = node.x + sprite.x − 自言語インク引っ込み。
    const inkRight = (
      e: EntryShape,
      lang: 'ja' | 'en',
      displayH: number
    ): number =>
      e.node.x +
      e.sprite!.x -
      menuInkInsetPx(TITLE_MENU_INK[lang][e.action as TitleMenuKind], displayH)

    for (const lang of ['ja', 'en'] as const) {
      localStorage.setItem('amanuma:lang', lang)
      const scene = makeScene()
      const t = internals(scene)
      const all = [...t.entries, ...(t.continueEntry ? [t.continueEntry] : [])]
      expect(all.map(e => e.action)).toEqual(kinds)
      // landscape (表示高 88, 右端 392)
      scene.applyLayout(800, 650)
      for (const e of all) {
        const kind = e.action as TitleMenuKind
        expect(e.node.x, `${lang}/${kind} node.x L`).toBe(392)
        expect(e.sprite!.x, `${lang}/${kind} sprite.x L`).toBeCloseTo(
          titleMenuInkShiftPx(lang, kind, 88),
          10
        )
        expect(
          e.spriteRightOffsetPx,
          `${lang}/${kind} underline right L`
        ).toBeCloseTo(titleMenuInkShiftPx(lang, kind, 88), 10)
        // インク右端は言語によらず 392 − 和文引っ込み に一致する。
        expect(inkRight(e, lang, 88), `${lang}/${kind} inkRight L`).toBeCloseTo(
          392 - menuInkInsetPx(TITLE_MENU_INK.ja[kind], 88),
          8
        )
      }
      if (lang === 'ja') {
        for (const e of all) expect(e.sprite!.x).toBe(0)
      } else {
        // 英語では少なくとも problem 行は 0 でないずらしが実際に付く。
        expect(all.find(e => e.action === 'problem')!.sprite!.x).toBeCloseTo(
          titleMenuInkShiftPx('en', 'problem', 88),
          10
        )
        expect(all.find(e => e.action === 'problem')!.sprite!.x).not.toBe(0)
      }
      // 問題段 players フェーズの人数行も同じずらしを受ける。
      for (const p of t.problemPlayerEntries) {
        const kind = p.action as TitleMenuKind
        expect(p.node.x, `${lang}/${kind} players node.x L`).toBe(392)
        expect(p.sprite!.x, `${lang}/${kind} players sprite.x L`).toBeCloseTo(
          titleMenuInkShiftPx(lang, kind, 88),
          10
        )
        expect(p.sprite!.x).toBeCloseTo(
          all.find(e => e.action === kind)!.sprite!.x,
          10
        )
      }
      // 選択段「はじめる」: sprite.x = バンド半幅 310 + ずらし。
      const start = t.setupEntries[2]
      expect(start.sprite!.x, `${lang} start sprite.x L`).toBeCloseTo(
        310 + setupStartInkShiftPx(lang, 88),
        10
      )
      expect(start.spriteRightOffsetPx, `${lang} start offset L`).toBeCloseTo(
        310 + setupStartInkShiftPx(lang, 88),
        10
      )
      // portrait (表示高 84, 右端 202): ずらしは表示高で引き直される。
      scene.applyLayout(420, 740)
      for (const e of all) {
        const kind = e.action as TitleMenuKind
        expect(e.node.x, `${lang}/${kind} node.x P`).toBe(202)
        expect(e.sprite!.x, `${lang}/${kind} sprite.x P`).toBeCloseTo(
          titleMenuInkShiftPx(lang, kind, 84),
          10
        )
        expect(inkRight(e, lang, 84), `${lang}/${kind} inkRight P`).toBeCloseTo(
          202 - menuInkInsetPx(TITLE_MENU_INK.ja[kind], 84),
          8
        )
      }
      for (const p of t.problemPlayerEntries) {
        const kind = p.action as TitleMenuKind
        expect(p.node.x, `${lang}/${kind} players node.x P`).toBe(202)
        expect(p.sprite!.x, `${lang}/${kind} players sprite.x P`).toBeCloseTo(
          titleMenuInkShiftPx(lang, kind, 84),
          10
        )
      }
      expect(start.sprite!.x, `${lang} start sprite.x P`).toBeCloseTo(
        310 + setupStartInkShiftPx(lang, 84),
        10
      )
      // 参考: 「はじめる」の和文基準インク引っ込み (表の自己整合)。
      expect(SETUP_START_INK.ja.canvasHeightPx).toBeGreaterThan(0)
    }
  })
})
