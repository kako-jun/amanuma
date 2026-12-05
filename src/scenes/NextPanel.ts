/**
 * Next 表示パネル (Issue #68、ラベル撤去は Issue #73)。
 *
 * 次に落ちる 2 つのブロックを縦に並べて表示する in-canvas HUD。
 * 盤面の右側 (PlayerBoard ローカルで boardWidth の外) に置かれる前提で、
 * 本クラス自体は幅を持たず、左上を原点にブロックプレビューだけを描く。
 *
 * ラベルは付けない (kako の最終決定, 2026-12-06, Issue #73)。
 * かつて「NEXT」「ON DECK」のテキストラベルを付けていたが、対戦時に
 * 「ON DECK」が P1 パネル横の空きに収まらず P2 盤面に被る問題が判明し、
 * 数字ラベル案も検討した末、ラベル自体を撤去することになった。
 * 順序は既存の視覚階層のみで伝える:
 * - 1 つ目 (次に落ちるブロック): 大きい (40px)・不透明。
 * - 2 つ目 (その次): 小さい (32px)・やや薄い (alpha 0.85)。
 *
 * デザイン (DESIGN.md):
 * - ブロックは盤面と同じガラスブロックテクスチャを使う。
 * - パネル背景などの装飾は足さない (写実プレートが質感を担う方針)。
 *
 * GameState は参照するだけで mutate しない。キューが変わったときだけ
 * スプライト/テキストを差し替える。
 */
import { Container, Graphics, Sprite, Text } from 'pixi.js'
import type { BlockValue } from '../types/GameState'
import { BLOCK_COLORS, UI_TEXT_PRIMARY } from '../constants/colors'
import { getGlassBlockTexture } from './effects/glassBlock'

/** 1 つ目 (次に落ちるブロック) のプレビューの一辺 [px]。 */
const NEXT_SIZE_PX = 40
/** 2 つ目 (その次のブロック) のプレビューの一辺 [px]。 */
const NEXT2_SIZE_PX = 32
/**
 * 1 つ目プレビューの上端 [px]。
 * ラベル撤去 (Issue #73) 前の縦リズム (ラベル 14px + 間隔 8px) を
 * そのまま残した値。パネル全体の配置は PlayerBoard 側で決まるため、
 * ここではプレビューの相対位置を変えない。
 */
const FIRST_PREVIEW_TOP_PX = 22
/**
 * 2 つ目プレビューの上端 [px]。
 * 1 つ目プレビュー上端 (22) + 1 つ目プレビュー (40) + 間隔 (16)
 * + 旧ラベル相当の高さ (14) + 間隔 (8) = 100。
 * ラベル撤去後も従来の縦リズムを維持する。
 */
const SECOND_PREVIEW_TOP_PX = 100

export class NextPanel extends Container {
  private readonly nextSprite: Sprite
  private readonly next2Sprite: Sprite
  private readonly nextFallback: Graphics
  private readonly next2Fallback: Graphics
  private readonly nextText: Text
  private readonly next2Text: Text
  /** 現在表示中のキュー (差し替え判定用)。 */
  private shown: [BlockValue, BlockValue] | null = null

  constructor() {
    super()
    this.nextSprite = new Sprite()
    this.nextSprite.x = 0
    this.nextSprite.y = FIRST_PREVIEW_TOP_PX
    this.nextSprite.width = NEXT_SIZE_PX
    this.nextSprite.height = NEXT_SIZE_PX
    this.addChild(this.nextSprite)
    this.nextFallback = new Graphics()
    this.nextFallback.x = this.nextSprite.x
    this.nextFallback.y = this.nextSprite.y
    this.addChild(this.nextFallback)
    this.nextText = makeBlockText(NEXT_SIZE_PX)
    this.nextText.x = NEXT_SIZE_PX / 2
    this.nextText.y = this.nextSprite.y + NEXT_SIZE_PX / 2
    this.addChild(this.nextText)

    this.next2Sprite = new Sprite()
    this.next2Sprite.x = (NEXT_SIZE_PX - NEXT2_SIZE_PX) / 2
    this.next2Sprite.y = SECOND_PREVIEW_TOP_PX
    this.next2Sprite.width = NEXT2_SIZE_PX
    this.next2Sprite.height = NEXT2_SIZE_PX
    this.next2Sprite.alpha = 0.85
    this.addChild(this.next2Sprite)
    this.next2Fallback = new Graphics()
    this.next2Fallback.x = this.next2Sprite.x
    this.next2Fallback.y = this.next2Sprite.y
    this.addChild(this.next2Fallback)
    this.next2Text = makeBlockText(NEXT2_SIZE_PX)
    this.next2Text.x = NEXT_SIZE_PX / 2
    this.next2Text.y = this.next2Sprite.y + NEXT2_SIZE_PX / 2
    this.addChild(this.next2Text)
  }

  /**
   * 表示キューを更新する。値が変わっていない場合は何もしない。
   * `nextBlocks[0]` = 次に落ちるブロック、`nextBlocks[1]` = その次のブロック。
   */
  setQueue(nextBlocks: readonly BlockValue[]): void {
    const first = nextBlocks[0]
    const second = nextBlocks[1]
    if (first === undefined || second === undefined) return
    if (this.shown && this.shown[0] === first && this.shown[1] === second)
      return
    this.shown = [first, second]
    applyPreview(
      this.nextSprite,
      this.nextFallback,
      this.nextText,
      first,
      NEXT_SIZE_PX,
      1
    )
    applyPreview(
      this.next2Sprite,
      this.next2Fallback,
      this.next2Text,
      second,
      NEXT2_SIZE_PX,
      0.85
    )
  }
}

function makeBlockText(sizePx: number): Text {
  const t = new Text({
    text: '',
    style: {
      fontFamily: 'Inter, system-ui, sans-serif',
      fontSize: Math.round(sizePx * 0.45),
      fontWeight: '700',
      fill: UI_TEXT_PRIMARY,
      align: 'center',
    },
  })
  t.anchor.set(0.5)
  t.visible = false
  return t
}

/**
 * 1 個のプレビューを差し替える。ガラススプライトが使える環境では
 * スプライト、使えない環境 (jsdom 等) では Graphics + 数字にフォールバック。
 */
function applyPreview(
  sprite: Sprite,
  fallback: Graphics,
  text: Text,
  value: BlockValue,
  sizePx: number,
  alpha: number
): void {
  // 階層付けの alpha は Sprite 経路とフォールバック経路 (Graphics + 数字
  // Text) の双方に同じ値で適用する (2 つ目は 0.85、1 つ目は 1)。
  sprite.alpha = alpha
  fallback.alpha = alpha
  text.alpha = alpha
  const texture = getGlassBlockTexture(value)
  if (texture) {
    sprite.texture = texture
    sprite.visible = true
    fallback.clear()
    fallback.visible = false
    text.visible = false
    return
  }
  sprite.visible = false
  fallback.clear()
  fallback
    .roundRect(0, 0, sizePx, sizePx, 8)
    .fill({ color: BLOCK_COLORS[value] })
  fallback.visible = true
  text.text = String(value)
  text.visible = true
}
