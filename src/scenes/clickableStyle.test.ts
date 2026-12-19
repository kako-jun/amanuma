/**
 * clickableStyle のユニットテスト (Issue #198)。
 *
 * クリック可能なテキストの共有スタイル (タイトルメニュー画像と同じ
 * 書体・白・シアングロー) の定数と factory の出力を固定する。
 */
import { describe, expect, it } from 'vitest'
import type { TextStyle } from 'pixi.js'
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
import { UI_TEXT_PRIMARY } from '../constants/colors'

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

describe('clickableStyle (Issue #198)', () => {
  it('CS198-T01: フォントスタックは完全一致、weight は 700、letterSpacing は 0', () => {
    expect(CLICKABLE_FONT_FAMILY).toBe(
      "'Noto Sans CJK JP', 'Hiragino Kaku Gothic ProN', 'Yu Gothic UI', 'Yu Gothic', sans-serif"
    )
    expect(CLICKABLE_FONT_WEIGHT).toBe('700')
    expect(CLICKABLE_LETTER_SPACING).toBe(0)
  })

  it('CS198-T02: 塗りは 0xffffff かつ UI_TEXT_PRIMARY、グロー色は 0xa5e8fa', () => {
    expect(CLICKABLE_FILL).toBe(0xffffff)
    expect(CLICKABLE_FILL).toBe(UI_TEXT_PRIMARY)
    expect(CLICKABLE_GLOW_COLOR).toBe(0xa5e8fa)
  })

  it('CS198-T03: グロー blur 比率は 14/128、hover はその 2 倍、alpha は 0.6 / 0.95', () => {
    expect(CLICKABLE_GLOW_BLUR_RATIO).toBe(14 / 128)
    expect(CLICKABLE_HOVER_GLOW_BLUR_RATIO).toBe(CLICKABLE_GLOW_BLUR_RATIO * 2)
    expect(CLICKABLE_GLOW_ALPHA).toBe(0.6)
    expect(CLICKABLE_HOVER_GLOW_ALPHA).toBe(0.95)
  })

  it('CS198-T04: clickableTextStyle(20) は共有スタイルで blur は 2.1875', () => {
    const style = clickableTextStyle(20)
    expectClickable(style, 20)
    const s = style.dropShadow as { blur: number } | null
    expect(s?.blur).toBeCloseTo(2.1875, 5)
  })

  it('CS198-T05: clickableTextStyle(16) の blur は 1.75', () => {
    const style = clickableTextStyle(16)
    expectClickable(style, 16)
    const s = style.dropShadow as { blur: number } | null
    expect(s?.blur).toBeCloseTo(1.75, 5)
  })

  it('CS198-T06: clickableHoverTextStyle は blur と alpha を強め、塗りは純白のまま', () => {
    const hover20 = clickableHoverTextStyle(20)
    expectClickable(hover20, 20, true)
    const s20 = hover20.dropShadow as { blur: number } | null
    expect(s20?.blur).toBeCloseTo(4.375, 5)
    expect(hover20.fill).toBe(0xffffff)

    const hover16 = clickableHoverTextStyle(16)
    expectClickable(hover16, 16, true)
    const s16 = hover16.dropShadow as { blur: number } | null
    expect(s16?.blur).toBeCloseTo(3.5, 5)
  })

  it("CS198-T07: align の既定は 'center' で、{align:'left'} は両 factory で尊重される", () => {
    expect(clickableTextStyle(20).align).toBe('center')
    expect(clickableHoverTextStyle(20).align).toBe('center')
    expect(clickableTextStyle(20, { align: 'left' }).align).toBe('left')
    expect(clickableHoverTextStyle(20, { align: 'left' }).align).toBe('left')
  })

  it('CS198-T08: clickableTextStyle(20) の 2 回の呼び出しは別インスタンスでフィールドは等しい', () => {
    const a = clickableTextStyle(20)
    const b = clickableTextStyle(20)
    expect(a).not.toBe(b)
    expect(b.fontFamily).toBe(a.fontFamily)
    expect(b.fontSize).toBe(a.fontSize)
    expect(b.fontWeight).toBe(a.fontWeight)
    expect(b.fill).toBe(a.fill)
    expect(b.letterSpacing).toBe(a.letterSpacing)
    expect(b.align).toBe(a.align)
    const sa = a.dropShadow as {
      color: unknown
      alpha: number
      blur: number
      angle: number
      distance: number
    } | null
    const sb = b.dropShadow as {
      color: unknown
      alpha: number
      blur: number
      angle: number
      distance: number
    } | null
    expect(sb?.color).toBe(sa?.color)
    expect(sb?.alpha).toBe(sa?.alpha)
    expect(sb?.blur).toBe(sa?.blur)
    expect(sb?.angle).toBe(sa?.angle)
    expect(sb?.distance).toBe(sa?.distance)
  })

  it('N228-CS-01: OPERABLE_FONT_SIZE_PX は 50 で、その blur は CSS 側の 2 桁丸め (5.47 / 10.94) の元になる', () => {
    expect(OPERABLE_FONT_SIZE_PX).toBe(50)
    const base = clickableTextStyle(OPERABLE_FONT_SIZE_PX)
    expectClickable(base, OPERABLE_FONT_SIZE_PX)
    const sb = base.dropShadow as { blur: number; alpha: number } | null
    expect(sb?.blur).toBeCloseTo(5.46875, 5)
    expect(sb?.blur).toBeCloseTo(
      OPERABLE_FONT_SIZE_PX * CLICKABLE_GLOW_BLUR_RATIO,
      5
    )
    expect(Math.round((sb?.blur ?? 0) * 100) / 100).toBe(5.47)
    expect(sb?.alpha).toBe(CLICKABLE_GLOW_ALPHA)

    const hover = clickableHoverTextStyle(OPERABLE_FONT_SIZE_PX)
    expectClickable(hover, OPERABLE_FONT_SIZE_PX, true)
    const sh = hover.dropShadow as { blur: number; alpha: number } | null
    expect(sh?.blur).toBeCloseTo(10.9375, 5)
    expect(Math.round((sh?.blur ?? 0) * 100) / 100).toBe(10.94)
    expect(sh?.alpha).toBe(CLICKABLE_HOVER_GLOW_ALPHA)
  })
})

describe('clickableStyle: 操作要素サイズの横断ガード (Issue #228)', () => {
  const modules = import.meta.glob<string>('../**/*.ts', {
    query: '?raw',
    import: 'default',
    eager: true,
  })
  const sources = Object.fromEntries(
    Object.entries(modules).filter(
      ([path]) =>
        !path.includes('.test.') && !path.endsWith('/clickableStyle.ts')
    )
  )

  it('N228-CS-02 [S]: 全シーンの factory 呼び出しの引数は OPERABLE_FONT_SIZE_PX (または OPERABLE_FONT_SIZE_PX を指す別名定数) か、もどる例外の 20 か、Issue #252 のスコープ例外定数か、Issue #44 の ChainPopup 例外定数だけである', () => {
    // スキャンが空転していないこと。
    expect(Object.keys(sources).length).toBeGreaterThan(10)
    // Issue #252 のスコープ例外 (実測で邪魔になる面だけを必要最小限に
    // 縮小する、ユーザーの新ルール)。例外はこの 5 定数だけであり、
    // 新しい例外を足すときは Issue と DESIGN.md §3 の表と合わせて
    // ここへも追加すること (無言の縮小を増やさないための番人)。
    // レビュー S2: 許可は名前だけでは不十分 — 定数を定義するファイルと
    // 定義値まで縛る (同名の定数が別ファイルに違う値で現れても
    // すり抜けられないようにする)。
    const issue252ExceptionArgs = new Map([
      [
        'SETUP_LABEL_PORTRAIT_FONT_SIZE_PX',
        { file: 'TitleScene.ts', value: 36 },
      ],
      [
        'LANGUAGE_ROW_PORTRAIT_FONT_SIZE_PX',
        { file: 'OptionsScene.ts', value: 34 },
      ],
      ['BATTLE_PAUSE_FONT_SIZE_PX', { file: 'ReplayScene.ts', value: 26 }],
      // Issue #317 の波及修正: バトルリプレイの棋譜行・前へ/次へ行も
      // 同じ 108px 予算で予算超過だったため、同じ #252 スコープ例外
      // として ReplayScene.ts 限定で登録する。
      ['BATTLE_KIFU_FONT_SIZE_PX', { file: 'ReplayScene.ts', value: 45 }],
      ['BATTLE_STEP_FONT_SIZE_PX', { file: 'ReplayScene.ts', value: 41 }],
      // Issue #346: バトルリプレイのハイライト行も同じ 108px 予算で
      // en「HIGHLIGHTS」(50px 時 307.9px) が予算超過のため、同じ
      // #252 スコープ例外として ReplayScene.ts 限定で登録する。
      ['BATTLE_HIGHLIGHT_FONT_SIZE_PX', { file: 'ReplayScene.ts', value: 17 }],
      // Issue #345: バトルリプレイの動画行も同じ 108px 予算で
      // en「VIDEO」が予算超過だったため、同じ #252 スコープ例外
      // として ReplayScene.ts 限定で登録する。Issue #352 で状態
      // ラベル (作成中 / 保存 / シェア) が増え、en「ENCODING」が
      // 新たな支配値になったため 20 へ再導出された。
      ['BATTLE_VIDEO_FONT_SIZE_PX', { file: 'ReplayScene.ts', value: 20 }],
    ])
    // Issue #44 レビュー修正 (SHOULD-5): 連鎖ポップアップは操作要素
    // ではない見出し級のニキシー提示 (DESIGN.md §3 の Chain popup 行)
    // であり、そのラベル / フォールバックも共有 factory を使うよう
    // 統一されたため、その 2 サイズを ChainPopup.ts 限定の例外として
    // 登録する (#252 例外と同じく、定義ファイルと定義形まで縛る)。
    // フォールバックはグリフ高さと同値であることが寸法の根拠なので、
    // 別名定義とグリフ高さ 64 の両方を確認する。
    const chainPopupExceptionArgs = new Map([
      [
        'CHAIN_POPUP_LABEL_FONT_SIZE_PX',
        {
          file: 'ChainPopup.ts',
          defRes: [
            /const CHAIN_POPUP_LABEL_FONT_SIZE_PX\s*=\s*40\s*(?:;|\r?\n|$)/,
          ],
        },
      ],
      [
        'CHAIN_POPUP_FALLBACK_FONT_SIZE_PX',
        {
          file: 'ChainPopup.ts',
          defRes: [
            /const CHAIN_POPUP_FALLBACK_FONT_SIZE_PX\s*=\s*CHAIN_POPUP_GLYPH_HEIGHT_PX\b/,
            /const CHAIN_POPUP_GLYPH_HEIGHT_PX\s*=\s*64\s*(?:;|\r?\n|$)/,
          ],
        },
      ],
    ])
    const callRe = /clickable(?:Hover)?TextStyle\(\s*([A-Za-z0-9_]+)/g
    const seen: string[] = []
    for (const [path, source] of Object.entries(sources)) {
      for (const m of source.matchAll(callRe)) {
        seen.push(`${path}: ${m[1]}`)
        if (m[1] === 'OPERABLE_FONT_SIZE_PX' || m[1] === '20') continue
        const exception = issue252ExceptionArgs.get(m[1])
        if (exception !== undefined) {
          // 例外定数は、その定義ファイルの中でのみ・定義値つきでのみ許す。
          expect(
            path.endsWith(`/${exception.file}`),
            `${path}: Issue #252 exception ${m[1]} is only allowed in ${exception.file}`
          ).toBe(true)
          const defRe = new RegExp(
            `const ${m[1]}\\s*=\\s*${exception.value}\\s*(?:;|\\r?\\n|$)`
          )
          expect(
            defRe.test(source),
            `${path}: ${m[1]} must be defined as ${exception.value} in ${exception.file}`
          ).toBe(true)
          continue
        }
        const chainPopupException = chainPopupExceptionArgs.get(m[1])
        if (chainPopupException !== undefined) {
          expect(
            path.endsWith(`/${chainPopupException.file}`),
            `${path}: Issue #44 exception ${m[1]} is only allowed in ${chainPopupException.file}`
          ).toBe(true)
          for (const defRe of chainPopupException.defRes) {
            expect(
              defRe.test(source),
              `${path}: ${m[1]} definition does not match the registered Issue #44 exception form`
            ).toBe(true)
          }
          continue
        }
        // 別名定数は、その定義自体が OPERABLE_FONT_SIZE_PX を指す
        // ことを同じファイル内で確認できた場合だけ許す。
        const aliasDef = new RegExp(
          `const ${m[1]}\\s*(?::[^=\\n]+)?=\\s*OPERABLE_FONT_SIZE_PX\\b`
        )
        expect(
          aliasDef.test(source),
          `${path}: factory argument ${m[1]} is neither OPERABLE_FONT_SIZE_PX, an alias of it, nor the back-row 20`
        ).toBe(true)
      }
    }
    // 既知の呼び出し面が実際に走査できていること (空振り防止)。
    expect(seen.length).toBeGreaterThanOrEqual(10)
    expect(seen.some(s => s.endsWith(': 20'))).toBe(true)
    expect(seen.some(s => s.endsWith(': OPERABLE_FONT_SIZE_PX'))).toBe(true)
    // 例外 5 定数がそれぞれ定義ファイルから実際に走査できていること
    // (レビュー S2 のファイル縛りが空振りしていないこと)。
    for (const [name, exception] of issue252ExceptionArgs) {
      expect(
        seen.some(s => s.endsWith(`${exception.file}: ${name}`)),
        `exception ${name} not seen in ${exception.file}`
      ).toBe(true)
    }
    // Issue #44 例外 2 定数も定義ファイルから実際に走査できていること。
    for (const [name, exception] of chainPopupExceptionArgs) {
      expect(
        seen.some(s => s.endsWith(`${exception.file}: ${name}`)),
        `exception ${name} not seen in ${exception.file}`
      ).toBe(true)
    }
  })
})
