/**
 * 連鎖ポップアップ (Issue #44)。
 *
 * 連鎖が 2 段以上に伸びた瞬間に自盤面の中央へ出す一過性の
 * 「N連鎖」表示。DESIGN.md §3 の family (3) ニキシー提示:
 * 数字はゲーム唯一の数字体系であるニキシー管グリフ
 * (`NixieGlyphRow`)、ラベルは文字グリフが存在しないため
 * ResultInfoDisplay の TIME / SCORE / MOVES と同じく共有
 * ゴシックスタック (`clickableStyle.ts` の生定数) で添える。
 * ライブメーターの差分行 (+N が数秒でフェードする) が
 * 一過性の数字提示の先例であり、本表示もその系譜に置く。
 *
 * タイミング・ポーズ・盤面フィットの計算はすべて純粋モジュール
 * `src/game/chainPopup.ts` が正典で、本クラスは描画と配線だけを
 * 担う。時刻は壁時計に依存せず、`update(deltaMs)` のフレーム
 * 時間だけを蓄積する (表示器と同じ規律)。
 *
 * 配置は PlayerBoard が決める (自盤面の幅中央・高さ 0.40)。
 * 本クラスは内容を行単位で自原点に中央寄せするだけで、
 * ポーズの scale / alpha / rise は内側の内容コンテナへ適用する
 * ため、外側の位置 (PlayerBoard が置いた x / y) は壊さない。
 *
 * 装飾レイヤーの契約: ニキシー原画が数字分揃っていない環境では
 * 全体を 1 つのゴシック Text へ倒す (`NixieScoreDisplay` の
 * フォールバックと同じ流儀)。表示できなくてもゲームは壊れない。
 */
import { Container, Text, TextStyle } from 'pixi.js'
import {
  chainPopupFitScale,
  chainPopupPose,
  createChainPopupState,
  triggerChainPopup,
  type ChainPopupState,
} from '../game/chainPopup'
import { nixieFlickerAt } from '../game/scoreDisplay'
import { t } from '../lib/i18n'
import { getLanguage } from '../lib/language'
import { NixieGlyphRow, type NixieTextureSet } from './NixieScoreDisplay'
import {
  CLICKABLE_FONT_FAMILY,
  CLICKABLE_FONT_WEIGHT,
  CLICKABLE_FILL,
  CLICKABLE_GLOW_ALPHA,
  CLICKABLE_GLOW_BLUR_RATIO,
  CLICKABLE_GLOW_COLOR,
  CLICKABLE_LETTER_SPACING,
} from './clickableStyle'

/**
 * 数字グリフの高さ [px]。
 *
 * 導出: リザルト情報ブロックの見出し級読み出しが 48px
 * (RESULT_INFO_GLYPH_HEIGHT_PX) であり、本表示はそれより上の
 * 「瞬間の祝祭」として一段大きくする。盤面幅 240px に対して
 * 2 桁 + ラベル (下記) の自然幅は約 190px に収まり、フィット
 * 縮小が通常連鎖では発動しない高さとして 64px を採る。
 */
export const CHAIN_POPUP_GLYPH_HEIGHT_PX = 64

/**
 * ラベル (連鎖 / CHAIN) のフォントサイズ [px]。
 *
 * 導出: 数字グリフ 64px のインク高 (キャンバス比で約 0.7 倍 ≒
 * 45px) と字面が揃うよう、その近傍の 40px とする。グリフの
 * 視覚的な重心 (管の芯) に対してラベルが勝たない大きさ。
 */
export const CHAIN_POPUP_LABEL_FONT_SIZE_PX = 40

/** 数字行とラベルの間隔 [px]。 */
export const CHAIN_POPUP_GAP_PX = 10

/**
 * フォールバック Text のフォントサイズ [px]。
 * ニキシー表示時の行高 (グリフ高さ 64px) と等しく置き、
 * フォールバックでも表示の占有感が変わらないようにする。
 */
export const CHAIN_POPUP_FALLBACK_FONT_SIZE_PX = CHAIN_POPUP_GLYPH_HEIGHT_PX

/**
 * 盤面上でのポップアップ中心の高さ比率 (PlayerBoard が配置に使う)。
 *
 * 導出: 盤面 (高さ 480px) の 0.40 = 上から 192px。盤面中央
 * (0.50) より僅かに上で、落下中ピースの通り道である上部と
 * プレイヤーの注視点である中央の間に置く。メーター類は盤面の
 * 外にあり、本表示が重なることはない (DESIGN.md §3)。
 */
export const CHAIN_POPUP_CENTER_Y_RATIO = 0.4

/**
 * ラベル / フォールバック共用の Text スタイル。
 *
 * `clickableStyle.ts` の生定数から組み立てる (操作要素ではない
 * ため hover を持つ対話 factory は使わず、グロー機構だけを
 * `clickableTextStyle` と同じ式で再現する: 常駐グロー =
 * GLOW_COLOR / GLOW_ALPHA / blur = fontSize × GLOW_BLUR_RATIO)。
 */
function chainPopupTextStyle(fontSize: number): TextStyle {
  return new TextStyle({
    fontFamily: CLICKABLE_FONT_FAMILY,
    fontSize,
    fontWeight: CLICKABLE_FONT_WEIGHT,
    fill: CLICKABLE_FILL,
    align: 'center',
    letterSpacing: CLICKABLE_LETTER_SPACING,
    dropShadow: {
      color: CLICKABLE_GLOW_COLOR,
      alpha: CLICKABLE_GLOW_ALPHA,
      blur: fontSize * CLICKABLE_GLOW_BLUR_RATIO,
      angle: 0,
      distance: 0,
    },
  })
}

export class ChainPopup extends Container {
  /** ニキシー表示かテキストフォールバックか (表示器と同じ契約)。 */
  readonly renderMode: 'artwork' | 'fallback'
  /** ポーズ (scale / alpha / rise) を適用する内容コンテナ。 */
  private readonly content = new Container()
  private readonly glyphRow: NixieGlyphRow | null
  private readonly labelText: Text | null
  private readonly fallbackText: Text | null
  private readonly boardWidthPx: number
  private popupState: ChainPopupState = createChainPopupState()
  /** 蓄積時計 [ms] (トリガーと明滅の評価に使う)。 */
  private nowMs = 0
  /** 現在の内容幅に対するフィット縮小 (show で再計算)。 */
  private fitScale = 1
  /** 現在表示中の連鎖段 (未表示なら 0、観測用)。 */
  private shownLevel = 0

  constructor(textures?: NixieTextureSet, boardWidthPx: number = 240) {
    super()
    this.boardWidthPx = boardWidthPx
    // 数字グリフが揃っているときだけニキシー表示にする。欠けて
    // いれば全体を 1 つのゴシック Text へ倒す (桁ごとに質感が
    // 違う表示にしない、NixieScoreDisplay と同じ判定)。
    const digits = String(2)
    this.renderMode = NixieGlyphRow.artworkReady(textures, digits)
      ? 'artwork'
      : 'fallback'
    if (this.renderMode === 'artwork') {
      this.glyphRow = new NixieGlyphRow(textures)
      this.content.addChild(this.glyphRow.container)
      this.labelText = new Text({
        text: '',
        style: chainPopupTextStyle(CHAIN_POPUP_LABEL_FONT_SIZE_PX),
      })
      this.labelText.anchor.set(0, 0.5)
      this.content.addChild(this.labelText)
      this.fallbackText = null
    } else {
      this.glyphRow = null
      this.labelText = null
      this.fallbackText = new Text({
        text: '',
        style: chainPopupTextStyle(CHAIN_POPUP_FALLBACK_FONT_SIZE_PX),
      })
      this.fallbackText.anchor.set(0.5, 0.5)
      this.content.addChild(this.fallbackText)
    }
    this.addChild(this.content)
    this.visible = false
  }

  /** 現在表示中の連鎖段 (未表示なら 0)。 */
  get currentChainLevel(): number {
    return this.shownLevel
  }

  /**
   * 連鎖段を表示する。最小段未満は純粋層が無視する
   * (表示中のものはそのまま)。表示中なら段を差し替えて
   * 時間軸を最初からやり直す (再パルス)。
   */
  show(chainLevel: number): void {
    const before = this.popupState.triggeredAtMs
    triggerChainPopup(this.popupState, chainLevel, this.nowMs)
    if (this.popupState.triggeredAtMs === null) return
    if (
      this.popupState.triggeredAtMs === before &&
      this.shownLevel === this.popupState.chainLevel &&
      this.visible
    ) {
      // 同一トリガーの再通知では組み立て直さない。
      return
    }
    this.shownLevel = this.popupState.chainLevel
    const labelText = t('chainPopup')
    if (this.glyphRow && this.labelText) {
      this.glyphRow.setText(
        String(this.shownLevel),
        CHAIN_POPUP_GLYPH_HEIGHT_PX
      )
      this.labelText.text = labelText
      const glyphWidth = this.glyphRow.width
      let labelWidth = 0
      try {
        labelWidth = this.labelText.width
      } catch {
        labelWidth = 0
      }
      const contentWidth = glyphWidth + CHAIN_POPUP_GAP_PX + labelWidth
      this.fitScale = chainPopupFitScale(contentWidth, this.boardWidthPx)
      // 行全体を自原点へ中央寄せする: 数字行は左端から、ラベルは
      // その右へ gap を空けて置き、垂直は両者とも原点に揃える。
      this.glyphRow.container.x = -contentWidth / 2
      this.glyphRow.container.y = -CHAIN_POPUP_GLYPH_HEIGHT_PX / 2
      this.labelText.x = -contentWidth / 2 + glyphWidth + CHAIN_POPUP_GAP_PX
      this.labelText.y = 0
    } else if (this.fallbackText) {
      // 日本語は数詞へ直接続け、英語は語間に空白を置く
      // (「3連鎖」 / "3 CHAIN")。
      this.fallbackText.text =
        getLanguage() === 'ja'
          ? `${this.shownLevel}${labelText}`
          : `${this.shownLevel} ${labelText}`
      let contentWidth = 0
      try {
        contentWidth = this.fallbackText.width
      } catch {
        contentWidth = 0
      }
      this.fitScale = chainPopupFitScale(contentWidth, this.boardWidthPx)
    }
    this.applyPose()
  }

  /** 即座に隠す (盤面の視覚状態リセット用)。 */
  clear(): void {
    this.popupState = createChainPopupState()
    this.shownLevel = 0
    this.visible = false
  }

  /** 1 フレーム進める (PlayerBoard.update から毎フレーム)。 */
  update(deltaMs: number): void {
    if (!Number.isFinite(deltaMs) || deltaMs < 0) deltaMs = 0
    this.nowMs += deltaMs
    // ニキシー管らしい微かな明滅 (他の全ニキシー表示と同じ)。
    this.glyphRow?.applyFlicker(this.nowMs)
    if (this.fallbackText) {
      this.fallbackText.alpha = Math.min(1, nixieFlickerAt(this.nowMs, 0))
    }
    this.applyPose()
  }

  /** 純粋層のポーズを内容コンテナへ適用する。 */
  private applyPose(): void {
    const pose = chainPopupPose(this.popupState, this.nowMs)
    this.visible = pose.visible
    if (!pose.visible) return
    this.content.alpha = pose.alpha
    const scale = this.fitScale * pose.scale
    this.content.scale.set(scale)
    this.content.y = pose.risePx
  }
}
