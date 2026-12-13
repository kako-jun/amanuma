/**
 * 左上の戻りナビゲーション要素 (Issue #134、Issue #235 で汎用化)。
 *
 * 戻りナビゲーション級 (「もどる」「タイトルへ」) の要素は全画面共通の
 * 例外として左上に置く (ユーザーの指示: 「タイトルへ はもどると同じ
 * 扱いで左上でいいのでは」、Issue #235)。本コンポーネントはその級の
 * 共有実装であり、ラベルはオプションで差し替える (既定は「もどる」)。
 * ゲーム画面 (シングル / 対戦) の左上では `main.ts` が「もどる」と
 * して置き、タップでタイトル画面へ戻る。右上に常駐していた
 * MuteButton オーバーレイの撤去と引き換えに新設した (音の ON/OFF は
 * 設定画面のサウンド行が担う)。
 *
 * デザインはタイトル / 設定画面の素テキスト行と同じ言語 (DESIGN.md):
 * - 枠・塗りなしの素のテキスト。スタイルは clickableStyle.ts の共有
 *   スタイル (Issue #198: タイトルメニュー画像と同じ書体・白・
 *   シアングロー、サイズのみ 20px)。
 * - hover でグローの強化 + 下線 (TitleScene / OptionsScene と同じ応答)。
 * - タップ判定はテキストより広く取る (高さは
 *   {@link BACK_BUTTON_ROW_HEIGHT_PX} = 46px)。
 *
 * 本コンポーネントは表示とタップ通知だけを担い、遷移先の決定や
 * プレイ中局面の保存は持たない (呼び出し側 `main.ts` の責務)。
 * 配置は `layout.ts` の純粋関数 `backButtonPosition` が決める。
 * 親の Container (= `app.stage`) に追加する想定で、表示 / 非表示の
 * 切り替えも呼び出し側が行う (タイトル画面自身には出さない)。
 */
import { Container, Graphics, Rectangle, Text } from 'pixi.js'
import { UI_SECONDARY } from '../constants/colors'
import { clickableHoverTextStyle, clickableTextStyle } from './clickableStyle'
import {
  getLanguage,
  onLanguageChange,
  type Language,
} from '../lib/language'
import { t, type StringKey } from '../lib/i18n'
import { BACK_BUTTON_HIT_WIDTH_PX, BACK_BUTTON_ROW_HEIGHT_PX } from './layout'

const baseStyle = clickableTextStyle(20, { align: 'left' })
const hoverStyle = clickableHoverTextStyle(20, { align: 'left' })

/**
 * ラベルの左端オフセット [px]。
 * 旧スタイルの letterSpacing 6 に合わせた光学補正 (+3) は、共有スタイルが
 * letterSpacing 0 (Issue #198) になったため不要になり、0 とする。
 */
export const LABEL_X = 0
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
 * - 共有スタイルは letterSpacing 0 (Issue #198) なので、字間の
 *   上乗せは無い (旧スタイルでは letter-spacing 6px が字間 2 箇所に
 *   乗り、合計 72px だった。さらに旧ラベル「戻る」2 字の時代は
 *   40 + 6 = 46px)。
 * 合計 60px。フォールバック先フォントによって送りが僅かにずれる
 * 可能性は残る推定値であり、実測値ではない (hover 装飾の下線なので、
 * 誤差の影響は見た目の数 px に留まる)。値の固定は BackButton.test.ts
 * の BB134-T12 が担う。
 */
export const LABEL_WIDTH_PX = 60

/**
 * 言語ごとのラベル想定幅 [px] (Issue #203)。
 *
 * ja は {@link LABEL_WIDTH_PX} の導出 (上記) のまま 60。
 * en のラベルは 'BACK' (ラテン大文字 4 字) で、同じ式で組み立てる:
 * - ラテン大文字の送りは 20px では各約 0.7em = 14px と見積もる
 *   (B / A / C / K はいずれも約 0.67〜0.72em) → 4 字で 56px。
 * - 共有スタイルは letterSpacing 0 (Issue #198) なので、字間の
 *   上乗せは無い (旧スタイルでは letter-spacing 6px が字間 3 箇所に
 *   乗り、合計 74px だった)。
 * 合計 56px。ja と同じく実測ではなく推定値であり、誤差の影響は
 * hover 下線の見た目の数 px に留まる。
 */
export const LABEL_WIDTH_PX_BY_LANGUAGE: Record<Language, number> = {
  ja: LABEL_WIDTH_PX,
  en: 56,
}

/** 言語ごとのラベル想定幅 [px] を返す (Issue #203)。 */
export function labelWidthPx(lang: Language): number {
  return LABEL_WIDTH_PX_BY_LANGUAGE[lang]
}

/**
 * 「タイトルへ」ラベルの言語ごとの想定幅 [px] (Issue #235)。
 *
 * 導出は「もどる」と同じ式 (推定値、hover 下線の長さ用):
 * - ja「タイトルへ」: 全角 5 字 × 1em (20px) = 100px。
 * - en 'BACK TO TITLE': ラテン大文字 11 字 × 約 0.7em (14px) = 154px、
 *   空白 2 箇所 × 約 0.3em (6px) = 12px、合計 166px。
 */
export const TITLE_LABEL_WIDTH_PX_BY_LANGUAGE: Record<Language, number> = {
  ja: 100,
  en: 166,
}

/**
 * 「タイトルへ」のタップ判定の幅 [px] (Issue #235)。
 * 最も広い en ラベル想定幅 (166px) を覆い、右側に僅かな余白を残す値。
 * 「もどる」の {@link BACK_BUTTON_HIT_WIDTH_PX} (110) では en ラベルが
 * 判定からはみ出すため、タイトルへ用は別に持つ。
 */
export const TITLE_HIT_WIDTH_PX = 190

/** BackButton のラベル差し替えオプション (Issue #235)。 */
export interface BackButtonOptions {
  /** 辞書キー (既定は 'backButton' = 「もどる」)。 */
  labelKey?: StringKey
  /** 言語ごとのラベル想定幅 [px] (hover 下線の長さ用)。 */
  labelWidthPxByLanguage?: Record<Language, number>
  /** タップ判定の幅 [px]。 */
  hitWidthPx?: number
}

/**
 * 「タイトルへ」用の BackButton オプション (Issue #235)。
 * リザルト / リプレイの左上要素はこれを渡して生成する。
 */
export const TITLE_BACK_BUTTON_OPTIONS: BackButtonOptions = {
  labelWidthPxByLanguage: TITLE_LABEL_WIDTH_PX_BY_LANGUAGE,
  hitWidthPx: TITLE_HIT_WIDTH_PX,
}

export class BackButton extends Container {
  private readonly labelText: Text
  private readonly underline: Graphics
  private readonly onTap: () => void
  private readonly unsubLanguage: () => void
  private readonly labelKey: StringKey
  private readonly labelWidthPxByLanguage: Record<Language, number>
  /** 現在の言語でのラベル想定幅 [px] (下線の長さ用、Issue #203)。 */
  private currentLabelWidthPx: number
  /**
   * 入力が有効かどうか (Issue #235)。リザルトの入力猶予 (#197) の
   * 間は利用側が false にし、その間はタップを発火させず hover 表示も
   * 出さない。ポインタの乗り状態自体は有効/無効によらず追跡し、
   * 有効化の瞬間に hover 表示を即座に反映する (ResultScene の操作行と
   * 同じ規律)。
   */
  private enabled = true
  private hovered = false

  constructor(onTap: () => void, options: BackButtonOptions = {}) {
    super()
    this.onTap = onTap
    this.labelKey = options.labelKey ?? 'backButton'
    this.labelWidthPxByLanguage =
      options.labelWidthPxByLanguage ?? LABEL_WIDTH_PX_BY_LANGUAGE
    const hitWidthPx = options.hitWidthPx ?? BACK_BUTTON_HIT_WIDTH_PX
    this.currentLabelWidthPx = this.labelWidthPxByLanguage[getLanguage()]

    this.labelText = new Text({ text: t(this.labelKey), style: baseStyle })
    this.labelText.anchor.set(0, 0.5)
    this.labelText.x = LABEL_X
    this.labelText.y = BACK_BUTTON_ROW_HEIGHT_PX / 2
    this.labelText.eventMode = 'static'
    this.labelText.cursor = 'pointer'
    // タップ判定は行全体 (高さ 46px、幅はオプションか layout.ts の固定値)。
    this.labelText.hitArea = new Rectangle(
      0,
      -BACK_BUTTON_ROW_HEIGHT_PX / 2,
      hitWidthPx,
      BACK_BUTTON_ROW_HEIGHT_PX
    )
    this.addChild(this.labelText)

    // hover 下線 (OptionsScene と同じ応答)。
    this.underline = new Graphics()
    this.underline.alpha = 0
    this.redrawUnderline()
    this.addChild(this.underline)

    this.labelText.on('pointerover', () => {
      this.hovered = true
      if (!this.enabled) return
      this.applyHoverVisual()
    })
    this.labelText.on('pointerout', () => {
      this.hovered = false
      this.applyRestVisual()
    })
    this.labelText.on('pointertap', () => {
      if (!this.enabled) return
      this.onTap()
    })

    // 本コンポーネントはシーンを跨いで使い回される (main.ts が 1 度
    // だけ生成する) ため、言語変更を購読してラベルと下線をその場で
    // 差し替える (Issue #203、OptionsScene の購読と同じ流儀)。
    this.unsubLanguage = onLanguageChange(lang => {
      this.labelText.text = t(this.labelKey, undefined, lang)
      this.currentLabelWidthPx = this.labelWidthPxByLanguage[lang]
      this.redrawUnderline()
    })
  }

  /** 現在のラベル文字列 (テスト・観測用)。 */
  get label(): string {
    return this.labelText.text
  }

  /** 入力が有効かどうか (Issue #235)。 */
  get isEnabled(): boolean {
    return this.enabled
  }

  /**
   * 入力の有効/無効を切り替える (Issue #235)。
   * 無効化すると見た目は静止表示へ戻りカーソルも default になる
   * (減光そのものは利用側が alpha で担う)。有効化の瞬間にポインタが
   * 乗ったままなら hover 表示を即座に反映する。
   */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled
    this.labelText.cursor = enabled ? 'pointer' : 'default'
    if (enabled && this.hovered) this.applyHoverVisual()
    else this.applyRestVisual()
  }

  /** hover 表示 (グロー強化 + 下線)。 */
  private applyHoverVisual(): void {
    this.labelText.style = hoverStyle
    this.underline.alpha = 0.85
  }

  /** 静止表示 (通常スタイル + 下線なし)。 */
  private applyRestVisual(): void {
    this.labelText.style = baseStyle
    this.underline.alpha = 0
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
