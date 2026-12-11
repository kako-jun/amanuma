/**
 * Next 表示パネル (Issue #68、ラベル撤去は Issue #73、ピース化は Issue #110)。
 *
 * 次に落ちる 2 つのピースを縦に並べて表示する in-canvas HUD。
 * 盤面の右側 (PlayerBoard ローカルで boardWidth の外) に置かれる前提で、
 * 本クラス自体は幅を持たず、左上を原点にピースプレビューだけを描く。
 *
 * ラベルは付けない (kako の最終決定, 2026-12-06, Issue #73)。
 * かつて「NEXT」「ON DECK」のテキストラベルを付けていたが、対戦時に
 * 「ON DECK」が P1 パネル横の空きに収まらず P2 盤面に被る問題が判明し、
 * 数字ラベル案も検討した末、ラベル自体を撤去することになった。
 * 順序は既存の視覚階層のみで伝える:
 * - 1 つ目 (次に落ちるピース): 大きい (40px 枠)・不透明。
 * - 2 つ目 (その次): 小さい (32px 枠)・やや薄い (alpha 0.85)。
 *
 * Issue #110: キュー要素は「値」ではなくピース (形状 + 各セルの値) に
 * なった。プレビューはピースの全セルを、枠内に収まるよう縮小して
 * セル配置そのままに描く (1 セルピースは従来と完全に同じ見た目)。
 *
 * デザイン (DESIGN.md):
 * - ブロックは盤面と同じガラスブロックテクスチャを使う。
 * - パネル背景などの装飾は足さない (写実プレートが質感を担う方針)。
 *
 * GameState は参照するだけで mutate しない。キューが変わったときだけ
 * スプライト/テキストを差し替える。
 */
import { Container, Graphics, Sprite, Text } from 'pixi.js'
import type { QueuedPiece } from '../types/GameState'
import { BLOCK_COLORS, UI_TEXT_PRIMARY } from '../constants/colors'
import { getGlassBlockTexture } from './effects/glassBlock'

/** 1 つ目 (次に落ちるピース) のプレビュー枠の一辺 [px]。 */
const NEXT_SIZE_PX = 40
/** 2 つ目 (その次のピース) のプレビュー枠の一辺 [px]。 */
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

/** 1 セル分のプレビュー表示物 (ガラス / フォールバック / 数字)。 */
interface CellPreview {
  sprite: Sprite
  fallback: Graphics
  text: Text
}

export class NextPanel extends Container {
  private readonly nextSprite: Sprite
  private readonly next2Sprite: Sprite
  private readonly nextFallback: Graphics
  private readonly next2Fallback: Graphics
  private readonly nextText: Text
  private readonly next2Text: Text
  /** 1 つ目ピースのアンカー以外のセルの表示物 (最大 2 セル分)。 */
  private readonly nextExtras: CellPreview[] = []
  /** 2 つ目ピースのアンカー以外のセルの表示物 (最大 2 セル分)。 */
  private readonly next2Extras: CellPreview[] = []
  /** 現在表示中のキュー (差し替え判定用)。 */
  private shown: [QueuedPiece, QueuedPiece] | null = null
  /** shown の署名 (shape + セル列)。同値判定に使う。 */
  private shownSignature: string | null = null

  constructor() {
    super()
    this.nextSprite = new Sprite()
    this.addChild(this.nextSprite)
    this.nextFallback = new Graphics()
    this.addChild(this.nextFallback)
    this.nextText = makeBlockText(NEXT_SIZE_PX)
    this.addChild(this.nextText)

    this.next2Sprite = new Sprite()
    this.addChild(this.next2Sprite)
    this.next2Fallback = new Graphics()
    this.addChild(this.next2Fallback)
    this.next2Text = makeBlockText(NEXT2_SIZE_PX)
    this.addChild(this.next2Text)
  }

  /**
   * 表示キューを更新する。値が変わっていない場合は何もしない。
   * `nextBlocks[0]` = 次に落ちるピース、`nextBlocks[1]` = その次のピース。
   */
  setQueue(nextBlocks: readonly QueuedPiece[]): void {
    const first = nextBlocks[0]
    const second = nextBlocks[1]
    if (first === undefined || second === undefined) return
    const signature = pieceSignature(first) + '|' + pieceSignature(second)
    if (this.shown !== null && this.shownSignature === signature) return
    this.shownSignature = signature
    this.shown = [first, second]
    this.applySlot(
      {
        sprite: this.nextSprite,
        fallback: this.nextFallback,
        text: this.nextText,
      },
      this.nextExtras,
      first,
      0,
      FIRST_PREVIEW_TOP_PX,
      NEXT_SIZE_PX,
      1
    )
    this.applySlot(
      {
        sprite: this.next2Sprite,
        fallback: this.next2Fallback,
        text: this.next2Text,
      },
      this.next2Extras,
      second,
      (NEXT_SIZE_PX - NEXT2_SIZE_PX) / 2,
      SECOND_PREVIEW_TOP_PX,
      NEXT2_SIZE_PX,
      0.85
    )
  }

  /**
   * 1 スロット分のピースプレビューを差し替える。
   *
   * ピースのバウンディングボックスが枠 (sizePx) に収まるようセル
   * サイズを決め、枠内で中央寄せする。アンカーセルは既存フィールド
   * (nextSprite 等)、残りのセルは extras プールで描く。
   */
  private applySlot(
    anchor: CellPreview,
    extras: CellPreview[],
    piece: QueuedPiece,
    originX: number,
    originY: number,
    sizePx: number,
    alpha: number
  ): void {
    const cells = piece.cells
    const minDCol = Math.min(...cells.map(c => c.dCol))
    const maxDCol = Math.max(...cells.map(c => c.dCol))
    const minDRow = Math.min(...cells.map(c => c.dRow))
    const maxDRow = Math.max(...cells.map(c => c.dRow))
    const boxCols = maxDCol - minDCol + 1
    const boxRows = maxDRow - minDRow + 1
    const cellPx = sizePx / Math.max(boxCols, boxRows)
    const startX = originX + (sizePx - boxCols * cellPx) / 2
    const startY = originY + (sizePx - boxRows * cellPx) / 2

    let extraIndex = 0
    for (const cell of cells) {
      const x = startX + (cell.dCol - minDCol) * cellPx
      const y = startY + (cell.dRow - minDRow) * cellPx
      if (cell.dCol === 0 && cell.dRow === 0) {
        applyCellPreview(anchor, cell.value, x, y, cellPx, alpha)
      } else {
        let preview = extras[extraIndex]
        if (preview === undefined) {
          preview = {
            sprite: new Sprite(),
            fallback: new Graphics(),
            text: makeBlockText(cellPx),
          }
          this.addChild(preview.sprite)
          this.addChild(preview.fallback)
          this.addChild(preview.text)
          extras.push(preview)
        }
        extraIndex++
        applyCellPreview(preview, cell.value, x, y, cellPx, alpha)
      }
    }
    // 今回使わなかった extras は隠す。
    for (let i = extraIndex; i < extras.length; i++) {
      extras[i].sprite.visible = false
      extras[i].fallback.visible = false
      extras[i].text.visible = false
    }
  }
}

/** ピースの同値判定用署名。 */
function pieceSignature(piece: QueuedPiece): string {
  return (
    piece.shape +
    ':' +
    piece.cells.map(c => `${c.value}@${c.dCol},${c.dRow}`).join(';')
  )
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
 * 1 セルのプレビューを (x, y)・一辺 cellPx で差し替える。ガラススプライトが
 * 使える環境ではスプライト、使えない環境 (jsdom 等) では Graphics + 数字に
 * フォールバック。
 */
function applyCellPreview(
  preview: CellPreview,
  value: QueuedPiece['cells'][number]['value'],
  x: number,
  y: number,
  cellPx: number,
  alpha: number
): void {
  const { sprite, fallback, text } = preview
  // 階層付けの alpha は Sprite 経路とフォールバック経路 (Graphics + 数字
  // Text) の双方に同じ値で適用する (2 つ目は 0.85、1 つ目は 1)。
  sprite.alpha = alpha
  fallback.alpha = alpha
  text.alpha = alpha
  sprite.x = x
  sprite.y = y
  sprite.width = cellPx
  sprite.height = cellPx
  fallback.x = x
  fallback.y = y
  text.x = x + cellPx / 2
  text.y = y + cellPx / 2
  text.style.fontSize = Math.round(cellPx * 0.45)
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
    .roundRect(0, 0, cellPx, cellPx, 8)
    .fill({ color: BLOCK_COLORS[value] })
  fallback.visible = true
  text.text = String(value)
  text.visible = true
}
