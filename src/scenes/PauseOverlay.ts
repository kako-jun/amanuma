/**
 * 一時停止オーバーレイ (Issue #43)。
 *
 * ポーズ自体は既存の機構 (`PlayerBoard.togglePause()` が status を
 * playing ↔ paused に切り替える) が担い、本コンポーネントは
 * 「paused のときに見える表示」だけを担う共有部品。GameScene
 * (シングル) と BattleScene (対戦) の両方が 1 つずつ持ち、
 * 盤面の現在 status から可視を駆動する (キーハンドラから直接
 * 切り替えないため、'paused' で保存された局面の復元時も最初から
 * 表示される)。
 *
 * 見た目はリザルトオーバーレイ (Issue #150) と同じ作法で揃える:
 * - 暗転は DESIGN.md §6 のオーバーレイ作法そのもの: UI_BG
 *   (#0f0f1a、純黒ではない) をビュー全体へ alpha 0.55 で敷く。
 *   値は `resultOverlay.ts` の `RESULT_OVERLAY_DIM_ALPHA` をそのまま
 *   共有する (リザルトとポーズで暗転の濃さが割れないように)。
 *   凍結した盤面は暗転の下に透けて見える。
 * - 見出し「PAUSE」は状態見出しとして、リザルト見出し / 設定見出しと
 *   同じ見出し系統の生成画像 (pause-heading-en.png、LED ドット
 *   マトリクス + Issue #194 の仕上げ、英語のみは Issue #262) で出す。
 *   表示もリザルト見出しと同じ: 高さ 64px、幅キャップは横長 720 /
 *   縦長 380、配置はビュー中央。テクスチャが無い場合だけ従来の
 *   Text 見出し (Inter 700) へフォールバックし、ポーズ状態が
 *   無表示になることはない (ResultScene / OptionsScene と同じ契約)。
 * - 操作要素は持たない (表示専用)。再開は従来通り P キーのトグル。
 *   入力を奪わないよう eventMode は 'none' に固定する。
 *
 * 座標系: 本コンテナの原点はビューの中心 (ResultScene /
 * OptionsScene と同じ中心原点)。配置は {@link PauseOverlay.layout}
 * がビュー寸法とモードから決め、シーン側は自シーンの座標系に
 * 合わせてコンテナ自体の位置だけを置く。
 */
import { Container, Graphics, Sprite, Text } from 'pixi.js'
import { UI_BG, UI_TEXT_PRIMARY } from '../constants/colors'
import { getPauseHeadingTexture } from '../assets/plates'
import { RESULT_OVERLAY_DIM_ALPHA } from './resultOverlay'
import { VIEW_H, VIEW_W, type LayoutMode } from './layout'

/**
 * 見出し画像の表示高さ [px] (Issue #43)。
 * ResultScene の見出し (Issue #208) / 設定見出し (Issue #257) と
 * 同じ流儀・同じ値: 画像全体 (ドット文字 + グロー) の高さを 64 に
 * 揃える。ResultScene 側の `HEADLINE_DISPLAY_HEIGHT_PX` と同値だが、
 * 見出し表示の計算を本コンポーネント内で完結させるためここに持つ
 * (OptionsScene が同じ理由で同値を持つ流儀に倣う)。
 */
export const PAUSE_HEADING_DISPLAY_HEIGHT_PX = 64

/**
 * 見出し画像の表示幅の上限 [px] (Issue #43)。
 * ResultScene の `HEADLINE_MAX_WIDTH_PX` (Issue #208) と同じ値:
 * モード別のビュー幅から内側マージンを引いた上限で、高さ基準の
 * スケールと小さい方を採る。現在の pause-heading-en.png
 * (948×308) は高さ基準で幅 ≈197px となり、どちらのキャップにも
 * 掛からない。
 */
export const PAUSE_HEADING_MAX_WIDTH_PX: Record<LayoutMode, number> = {
  landscape: 720,
  portrait: 380,
}

/** フォールバック Text 見出しの文言 (英語のみ、Issue #262 の見出し方針と同じ)。 */
export const PAUSE_HEADING_FALLBACK_TEXT = 'PAUSE'

export class PauseOverlay extends Container {
  /** 暗転 (ビュー全体を覆う矩形、layout で描き直す)。 */
  private readonly dim: Graphics
  /**
   * 見出し: 原則は生成画像の Sprite。テクスチャが未読み込み /
   * 読み込み失敗 / テスト環境の場合は Text にフォールバックする。
   */
  private readonly heading: Sprite | Text

  constructor() {
    super()
    // 初期状態は非表示。シーン側が盤面の status から setPaused で駆動する。
    this.visible = false
    // 表示専用: ポインタ入力を一切奪わない。
    this.eventMode = 'none'

    this.dim = new Graphics()
    this.dim.eventMode = 'none'
    this.addChild(this.dim)

    const headingTexture = getPauseHeadingTexture()
    if (headingTexture) {
      const sprite = new Sprite(headingTexture)
      sprite.eventMode = 'none'
      sprite.anchor.set(0.5)
      this.heading = sprite
      this.addChild(sprite)
    } else {
      const heading = new Text({
        text: PAUSE_HEADING_FALLBACK_TEXT,
        style: {
          fontFamily: 'Inter, system-ui, sans-serif',
          fontSize: 48,
          fontWeight: '700',
          fill: UI_TEXT_PRIMARY,
          align: 'center',
        },
      })
      heading.eventMode = 'none'
      heading.anchor.set(0.5)
      this.heading = heading
      this.addChild(heading)
    }

    // 既定は横長ビュー (対戦と、レイアウト未適用時のシングル)。
    // シーン側のレイアウト適用が実ビューで引き直す。
    this.layout(VIEW_W, VIEW_H, 'landscape')
  }

  /**
   * ポーズ状態へ表示を同期する。盤面の現在 status が 'paused' の
   * ときだけ true を渡すこと (駆動はシーン側の責務)。
   */
  setPaused(paused: boolean): void {
    this.visible = paused
  }

  /** 現在ポーズ表示中かどうか (`visible` の意味づけ用 getter)。 */
  get isPausedShown(): boolean {
    return this.visible
  }

  /**
   * ビュー寸法に応じた配置を適用する。
   *
   * 暗転は原点 (ビュー中心) を中心にビュー全体を覆うよう描き直し、
   * 見出しはビュー中央 (原点) へ置く。見出し画像は表示高さを
   * {@link PAUSE_HEADING_DISPLAY_HEIGHT_PX} に揃えつつ、モード別の
   * 幅上限を超えないスケールにする (ResultScene と同じ計算)。
   */
  layout(viewW: number, viewH: number, mode: LayoutMode): void {
    this.dim.clear()
    this.dim
      .rect(-viewW / 2, -viewH / 2, viewW, viewH)
      .fill({ color: UI_BG, alpha: RESULT_OVERLAY_DIM_ALPHA })
    this.heading.x = 0
    this.heading.y = 0
    if (this.heading instanceof Sprite) {
      const tex = this.heading.texture
      if (tex.width > 0 && tex.height > 0) {
        const scale = Math.min(
          PAUSE_HEADING_DISPLAY_HEIGHT_PX / tex.height,
          PAUSE_HEADING_MAX_WIDTH_PX[mode] / tex.width
        )
        this.heading.scale.set(scale)
      }
    }
  }
}
