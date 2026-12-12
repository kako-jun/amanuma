/**
 * 左上の「もどる」ボタン (Issue #134)。
 *
 * ゲーム画面 (シングル / 対戦) の左上に置き、タップでタイトル画面へ
 * 戻るための素のテキスト。右上に常駐していた MuteButton オーバーレイの
 * 撤去と引き換えに新設した (音の ON/OFF は設定画面のサウンド行が担う)。
 *
 * デザインはタイトル / 設定画面の素テキスト行と同じ言語 (DESIGN.md):
 * - 枠・塗りなしの素のテキスト (Inter 20px、weight 600、letter-spacing 6)。
 * - hover でシアンのグロー + 下線 (TitleScene / OptionsScene と同じ応答)。
 * - タップ判定はテキストより広く取る (高さは
 *   {@link BACK_BUTTON_ROW_HEIGHT_PX} = 46px)。
 *
 * 本コンポーネントは表示とタップ通知だけを担い、遷移先の決定や
 * プレイ中局面の保存は持たない (呼び出し側 `main.ts` の責務)。
 * 配置は `layout.ts` の純粋関数 `backButtonPosition` が決める。
 * 親の Container (= `app.stage`) に追加する想定で、表示 / 非表示の
 * 切り替えも呼び出し側が行う (タイトル画面自身には出さない)。
 */
import { Container, Graphics, Rectangle, Text, TextStyle } from 'pixi.js'
import { UI_SECONDARY, UI_TEXT_PRIMARY } from '../constants/colors'
import {
  getLanguage,
  onLanguageChange,
  type Language,
} from '../lib/language'
import { t } from '../lib/i18n'
import { BACK_BUTTON_HIT_WIDTH_PX, BACK_BUTTON_ROW_HEIGHT_PX } from './layout'

const baseStyle = new TextStyle({
  fontFamily: 'Inter, system-ui, sans-serif',
  fontSize: 20,
  fontWeight: '600',
  fill: UI_TEXT_PRIMARY,
  align: 'left',
  letterSpacing: 6,
})
const hoverStyle = new TextStyle({
  fontFamily: 'Inter, system-ui, sans-serif',
  fontSize: 20,
  fontWeight: '600',
  fill: 0xd9fbff,
  align: 'left',
  letterSpacing: 6,
  dropShadow: {
    color: UI_SECONDARY,
    alpha: 0.85,
    blur: 8,
    angle: 0,
    distance: 0,
  },
})

/** ラベルの左端の光学補正 [px] (letterSpacing 分、TitleScene と同じ流儀)。 */
export const LABEL_X = 3
/** hover 下線の、ラベル中心からの縦オフセット [px] (OptionsScene と同じ)。 */
const UNDERLINE_OFFSET_Y = 17
/**
 * ラベル「もどる」の想定幅 [px] (下線の長さ用、推定値)。
 *
 * OptionsScene / TitleScene の下線は `Text.width` の実測から長さを
 * 決めるが、ここでは使えない: 本コンポーネントは生成時に一度だけ
 * 下線を引くため、生成時に実測すると canvas 計測に依存し、計測環境
 * (テスト環境では canvas が無く例外になる) で落ちる。そこで実測と
 * 同じ式で推定を組み立てる:
 * - 全角 3 字 (も・ど・る) の送りは各 1em = 20px → 60px。
 * - letter-spacing 6px は、Pixi の計測 (CanvasTextMetrics) では
 *   字間 (grapheme 数 − 1 = 2 箇所) にだけ乗り、末尾には乗らない
 *   → +12px。
 * 合計 72px (旧ラベル「戻る」2 字の時代は 40 + 6 = 46px。さらに
 * 以前の 52 は末尾の字間も数えた二重計上で、誤りだった)。
 * フォールバック先フォントによって送りが僅かにずれる
 * 可能性は残る推定値であり、実測値ではない (hover 装飾の下線なので、
 * 誤差の影響は見た目の数 px に留まる)。値の固定は BackButton.test.ts
 * の BB134-T12 が担う。
 */
export const LABEL_WIDTH_PX = 72

/**
 * 言語ごとのラベル想定幅 [px] (Issue #203)。
 *
 * ja は {@link LABEL_WIDTH_PX} の導出 (上記) のまま 72。
 * en のラベルは 'BACK' (ラテン大文字 4 字) で、同じ式で組み立てる:
 * - ラテン大文字の送りは Inter 20px・weight 600 では各約 0.7em
 *   = 14px と見積もる (B / A / C / K はいずれも約 0.67〜0.72em)
 *   → 4 字で 56px。
 * - letter-spacing 6px は字間 (grapheme 数 − 1 = 3 箇所) にだけ
 *   乗る → +18px。
 * 合計 74px。ja と同じく実測ではなく推定値であり、誤差の影響は
 * hover 下線の見た目の数 px に留まる。
 */
export const LABEL_WIDTH_PX_BY_LANGUAGE: Record<Language, number> = {
  ja: LABEL_WIDTH_PX,
  en: 74,
}

/** 言語ごとのラベル想定幅 [px] を返す (Issue #203)。 */
export function labelWidthPx(lang: Language): number {
  return LABEL_WIDTH_PX_BY_LANGUAGE[lang]
}

export class BackButton extends Container {
  private readonly labelText: Text
  private readonly underline: Graphics
  private readonly onTap: () => void
  private readonly unsubLanguage: () => void
  /** 現在の言語でのラベル想定幅 [px] (下線の長さ用、Issue #203)。 */
  private currentLabelWidthPx: number

  constructor(onTap: () => void) {
    super()
    this.onTap = onTap
    this.currentLabelWidthPx = labelWidthPx(getLanguage())

    this.labelText = new Text({ text: t('backButton'), style: baseStyle })
    this.labelText.anchor.set(0, 0.5)
    this.labelText.x = LABEL_X
    this.labelText.y = BACK_BUTTON_ROW_HEIGHT_PX / 2
    this.labelText.eventMode = 'static'
    this.labelText.cursor = 'pointer'
    // タップ判定は行全体 (高さ 46px、幅は layout.ts の固定値)。
    this.labelText.hitArea = new Rectangle(
      0,
      -BACK_BUTTON_ROW_HEIGHT_PX / 2,
      BACK_BUTTON_HIT_WIDTH_PX,
      BACK_BUTTON_ROW_HEIGHT_PX
    )
    this.addChild(this.labelText)

    // hover 下線 (OptionsScene と同じ応答)。
    this.underline = new Graphics()
    this.underline.alpha = 0
    this.redrawUnderline()
    this.addChild(this.underline)

    this.labelText.on('pointerover', () => {
      this.labelText.style = hoverStyle
      this.underline.alpha = 0.85
    })
    this.labelText.on('pointerout', () => {
      this.labelText.style = baseStyle
      this.underline.alpha = 0
    })
    this.labelText.on('pointertap', () => {
      this.onTap()
    })

    // 本コンポーネントはシーンを跨いで使い回される (main.ts が 1 度
    // だけ生成する) ため、言語変更を購読してラベルと下線をその場で
    // 差し替える (Issue #203、OptionsScene の購読と同じ流儀)。
    this.unsubLanguage = onLanguageChange(lang => {
      this.labelText.text = t('backButton', undefined, lang)
      this.currentLabelWidthPx = labelWidthPx(lang)
      this.redrawUnderline()
    })
  }

  /** hover 下線を現在の言語のラベル幅で引き直す (Issue #203)。 */
  private redrawUnderline(): void {
    this.underline.clear()
    this.underline
      .moveTo(LABEL_X, BACK_BUTTON_ROW_HEIGHT_PX / 2 + UNDERLINE_OFFSET_Y)
      .lineTo(
        LABEL_X + this.currentLabelWidthPx,
        BACK_BUTTON_ROW_HEIGHT_PX / 2 + UNDERLINE_OFFSET_Y
      )
      .stroke({ color: UI_SECONDARY, alpha: 0.9, width: 1 })
  }

  override destroy(options?: Parameters<Container['destroy']>[0]): void {
    this.unsubLanguage()
    super.destroy(options ?? { children: true })
  }
}
