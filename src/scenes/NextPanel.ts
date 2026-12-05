/**
 * Next 表示パネル (Issue #68)。
 *
 * 「NEXT」と「ON DECK」の 2 つを縦に並べて表示する in-canvas HUD。
 * 盤面の右側 (PlayerBoard ローカルで boardWidth の外) に置かれる前提で、
 * 本クラス自体は幅を持たず、左上を原点にラベル + ブロックプレビューを描く。
 *
 * デザイン (DESIGN.md):
 * - フォントは Inter、ラベルは text-primary (NEXT) / text-secondary 相当の
 *   alpha (ON DECK) で明快に階層を付ける。
 * - ブロックは盤面と同じガラスブロックテクスチャを使い、「NEXT」を大きく、
 *   「ON DECK」を一回り小さく + やや薄く見せる。
 * - パネル背景などの装飾は足さない (写実プレートが質感を担う方針)。
 *
 * GameState は参照するだけで mutate しない。キューが変わったときだけ
 * スプライト/テキストを差し替える。
 */
import { Container, Graphics, Sprite, Text } from 'pixi.js'
import type { BlockValue } from '../types/GameState'
import { BLOCK_COLORS, UI_TEXT_PRIMARY } from '../constants/colors'
import { getGlassBlockTexture } from './effects/glassBlock'

/** 「NEXT」プレビューの一辺 [px]。 */
const NEXT_SIZE_PX = 40
/** 「ON DECK」プレビューの一辺 [px]。 */
const NEXT2_SIZE_PX = 32
/**
 * ラベルとそのプレビューの間隔 [px]。
 * なお 1 段目プレビュー下端 → 2 段目ラベル間は GAP_PX * 2 = 16px
 * (下の secondTop 計算参照。DESIGN.md の 16px グリッドに沿う)。
 */
const GAP_PX = 8
const LABEL_HEIGHT_PX = 14

export class NextPanel extends Container {
  private readonly nextLabel: Text
  private readonly next2Label: Text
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
    this.nextLabel = makeLabel('NEXT', 1)
    this.nextLabel.y = 0
    this.addChild(this.nextLabel)

    this.nextSprite = new Sprite()
    this.nextSprite.x = 0
    this.nextSprite.y = LABEL_HEIGHT_PX + GAP_PX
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

    // 2 段目の開始位置: ラベル (14) + 間隔 (8) + 1 段目プレビュー (40)
    // + 間隔 (GAP_PX * 2 = 16)。
    const secondTop = LABEL_HEIGHT_PX + GAP_PX + NEXT_SIZE_PX + GAP_PX * 2
    this.next2Label = makeLabel('ON DECK', 0.7)
    this.next2Label.y = secondTop
    this.addChild(this.next2Label)

    this.next2Sprite = new Sprite()
    this.next2Sprite.x = (NEXT_SIZE_PX - NEXT2_SIZE_PX) / 2
    this.next2Sprite.y = secondTop + LABEL_HEIGHT_PX + GAP_PX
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
   * `nextBlocks[0]` = NEXT、`nextBlocks[1]` = ON DECK。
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

function makeLabel(text: string, alpha: number): Text {
  const t = new Text({
    text,
    style: {
      fontFamily: 'Inter, system-ui, sans-serif',
      fontSize: 14,
      fontWeight: '600',
      fill: UI_TEXT_PRIMARY,
    },
  })
  t.alpha = alpha
  return t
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
  // Text) の双方に同じ値で適用する (「ON DECK」は 0.85、「NEXT」は 1)。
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
