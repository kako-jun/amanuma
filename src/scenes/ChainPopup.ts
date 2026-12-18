/**
 * 連鎖ポップアップ (Issue #44)。
 *
 * 連鎖が 2 段以上に伸びた瞬間に自盤面の中央へ出す一過性の
 * 「N CHAIN」表示。DESIGN.md §3 の family (3) ニキシー提示:
 * 数字はゲーム唯一の数字体系であるニキシー管グリフ
 * (`NixieGlyphRow`)、ラベル「CHAIN」も Issue #330 で数字と
 * 同じ原画様式の文字グリフ (`nixie-letter-*.png`) が加わり、
 * 揃っているときは文字行も `NixieGlyphRow` で描く (kako の
 * 指示「Chainのときの英語フォントも数字フォントも、まったく
 * 無関係なものよりはこのゲームに出ているほかのフォントに
 * 馴染むものにして。同じフォントの変形とかね」)。描画は
 * 3 段階: 数字+文字グリフ揃い → 全部ニキシー / 数字のみ →
 * 従来の混成 (数字グリフ + 共有ゴシックラベル) / 数字なし →
 * 従来の単一 Text フォールバック。公開 `renderMode` は従来
 * 通りで、artwork は数字グリフがある状態を指す。ライブ
 * メーターの差分行 (+N が数秒でフェードする) が一過性の
 * 数字提示の先例であり、本表示もその系譜に置く。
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
import { Container, Text } from 'pixi.js'
import {
  CHAIN_POPUP_LABEL,
  chainPopupFitScale,
  chainPopupPose,
  chainPopupRowLayout,
  createChainPopupState,
  triggerChainPopup,
  type ChainPopupState,
} from '../game/chainPopup'
import { nixieFlickerAt } from '../game/scoreDisplay'
import { NixieGlyphRow, type NixieTextureSet } from './NixieScoreDisplay'
import { clickableTextStyle } from './clickableStyle'

/** 数字行とラベルの間隔 [px] (正典は純粋モジュール側)。 */
export { CHAIN_POPUP_GAP_PX } from '../game/chainPopup'

/** ポップアップのラベル (英語固定、正典は純粋モジュール側)。 */
export { CHAIN_POPUP_LABEL } from '../game/chainPopup'

/**
 * 数字グリフの高さ [px]。
 *
 * 導出: リザルト情報ブロックの見出し級読み出しが 48px
 * (RESULT_INFO_GLYPH_HEIGHT_PX) であり、本表示はそれより上の
 * 「瞬間の祝祭」として一段大きくする。盤面幅 240px に対して
 * 1 桁 + ラベルの自然幅は ≈213px (グリフ 1 桁 ≈42.7px +
 * gap 10px + 文字グリフ行 160.7px、Issue #330。ラベルは
 * 英語固定 (Issue #315) のため言語別の幅はない) で、フィット
 * 閾値 224px (盤面幅 − 左右マージン 16px) を下回り、フィット
 * 縮小が通常連鎖 (1 桁) では発動しない高さとして 64px を採る。
 * 2 桁では自然幅 ≈261px でフィット縮小が発動する
 * ({@link CHAIN_POPUP_LABEL_GLYPH_HEIGHT_PX} の導出を参照)。
 */
export const CHAIN_POPUP_GLYPH_HEIGHT_PX = 64

/**
 * ラベル (CHAIN、英語固定) のフォントサイズ [px]。
 *
 * Issue #330 以降、このサイズを使うのは混成段階 (数字グリフは
 * 揃ったが文字グリフが欠けた場合) のゴシックラベルだけである。
 * 全部ニキシー段階の文字行の高さは
 * {@link CHAIN_POPUP_LABEL_GLYPH_HEIGHT_PX} が正典。
 *
 * 導出: 数字グリフ 64px のインク高 (キャンバス比で約 0.7 倍 ≒
 * 45px) と字面が揃うよう、その近傍の 40px とする。グリフの
 * 視覚的な重心 (管の芯) に対してラベルが勝たない大きさ。
 */
export const CHAIN_POPUP_LABEL_FONT_SIZE_PX = 40

/**
 * 文字グリフ行 (CHAIN) のグリフ高さ [px] (Issue #330)。
 *
 * 実測導出 (グリフ寸法は `src/game/scoreDisplay.ts` の
 * `NIXIE_GLYPH_ASPECT` = 96/144 と `NIXIE_GLYPH_GAP_RATIO` =
 * 0.08 から決まる純粋な幾何):
 * - 文字行の自然幅は高さ h に対して 5 × (2h/3) + 4 × 0.08h =
 *   3.6533h。h = 44 では 160.7px で、1 桁連鎖の行自然幅は
 *   数字 42.67 + gap 10 + 160.7 = 213.4px となり、フィット
 *   閾値 224px (盤面幅 240 − マージン 16) を超えない — 通常
 *   連鎖 (1 桁) でフィット縮小は発動しない。h = 46 では
 *   220.7px と閾値まで 3.3px しか残らない。
 * - 文字グリフのフィラメントインク高は実測でキャンバスの
 *   132–141/144 (約 0.92–0.98)。h = 44 では約 40–43px となり、
 *   数字のインク (64px グリフで 98–102/144 ≒ 44–45px) に
 *   従属しつつ、旧ゴシックラベル (40px) の存在感を下回らない。
 *   h = 46 では約 42–45px と数字のインクに並んでしまう。
 * - 2 桁連鎖では行自然幅が 数字 90.5 + gap 10 + 160.7 =
 *   261.2px で閾値を超え、フィット縮小 ≈0.858 が発動する
 *   (実測、DESIGN.md §3 に記録)。
 */
export const CHAIN_POPUP_LABEL_GLYPH_HEIGHT_PX = 44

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

export class ChainPopup extends Container {
  /** ニキシー表示かテキストフォールバックか (表示器と同じ契約)。 */
  readonly renderMode: 'artwork' | 'fallback'
  /** ポーズ (scale / alpha / rise) を適用する内容コンテナ。 */
  private readonly content = new Container()
  private readonly glyphRow: NixieGlyphRow | null
  /** 文字グリフ行 (全部ニキシー段階のみ、Issue #330)。 */
  private readonly labelRow: NixieGlyphRow | null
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
    // 文字グリフも揃っていれば全部ニキシー段階 (Issue #330)。
    // 数字だけなら従来の混成 (数字グリフ + ゴシックラベル)。
    const lettersReady =
      this.renderMode === 'artwork' &&
      NixieGlyphRow.artworkReady(textures, CHAIN_POPUP_LABEL)
    if (this.renderMode === 'artwork' && lettersReady) {
      this.glyphRow = new NixieGlyphRow(textures)
      this.content.addChild(this.glyphRow.container)
      this.labelRow = new NixieGlyphRow(textures)
      this.content.addChild(this.labelRow.container)
      this.labelText = null
      this.fallbackText = null
    } else if (this.renderMode === 'artwork') {
      this.glyphRow = new NixieGlyphRow(textures)
      this.content.addChild(this.glyphRow.container)
      this.labelRow = null
      this.labelText = new Text({
        text: '',
        // 非対話の提示だが、スタイルは clickableStyle の委任先に
        // 従い共有 factory をそのまま使う (factory 自体は hover
        // 状態を持たない — hover は clickableHoverTextStyle 側)。
        // 全フィールド (書体・ウェイト・塗り・字間 0・常駐グロー)
        // が従来の手組みと一致することを確認済みで、見た目は
        // 変わらない。サイズは操作要素ではない見出し級提示の
        // 寸法であり、clickableStyle.test.ts の横断ガードへ
        // ChainPopup 例外として登録してある (DESIGN.md §3)。
        style: clickableTextStyle(CHAIN_POPUP_LABEL_FONT_SIZE_PX),
      })
      this.labelText.anchor.set(0, 0.5)
      this.content.addChild(this.labelText)
      this.fallbackText = null
    } else {
      this.glyphRow = null
      this.labelRow = null
      this.labelText = null
      this.fallbackText = new Text({
        text: '',
        style: clickableTextStyle(CHAIN_POPUP_FALLBACK_FONT_SIZE_PX),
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
    // ラベルは英語固定 (Issue #315): 辞書は経由しない。
    const labelText = CHAIN_POPUP_LABEL
    if (this.glyphRow && this.labelRow) {
      // 全部ニキシー段階 (Issue #330): ラベルも文字グリフ行で
      // 描く。行レイアウトは混成段階と同じ純粋関数が正典で、
      // ラベル幅には文字行の実幅を使う。垂直は数字行・文字行
      // とも中心を原点に揃える。
      this.glyphRow.setText(
        String(this.shownLevel),
        CHAIN_POPUP_GLYPH_HEIGHT_PX
      )
      this.labelRow.setText(labelText, CHAIN_POPUP_LABEL_GLYPH_HEIGHT_PX)
      const layout = chainPopupRowLayout(
        this.glyphRow.width,
        this.labelRow.width,
        this.boardWidthPx
      )
      this.fitScale = layout.fitScale
      this.glyphRow.container.x = layout.glyphXPx
      this.glyphRow.container.y = -CHAIN_POPUP_GLYPH_HEIGHT_PX / 2
      this.labelRow.container.x = layout.labelXPx
      this.labelRow.container.y = -CHAIN_POPUP_LABEL_GLYPH_HEIGHT_PX / 2
    } else if (this.glyphRow && this.labelText) {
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
      // 行レイアウト (中央寄せ・フィット) は純粋関数が正典:
      // 数字行は内容幅の左端から、ラベルはその右へ gap を空けて
      // 置き、垂直は両者とも原点に揃える。
      const layout = chainPopupRowLayout(
        glyphWidth,
        labelWidth,
        this.boardWidthPx
      )
      this.fitScale = layout.fitScale
      this.glyphRow.container.x = layout.glyphXPx
      this.glyphRow.container.y = -CHAIN_POPUP_GLYPH_HEIGHT_PX / 2
      this.labelText.x = layout.labelXPx
      this.labelText.y = 0
    } else if (this.fallbackText) {
      // ラベルは英語固定の "CHAIN" (Issue #315) なので、数詞と
      // ラベルの間には常に語間の空白を 1 つ置く ("3 CHAIN")。
      this.fallbackText.text = `${this.shownLevel} ${labelText}`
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
    this.labelRow?.applyFlicker(this.nowMs)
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
