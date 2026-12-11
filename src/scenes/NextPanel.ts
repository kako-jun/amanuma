/**
 * Next 表示パネル (Issue #68、ラベル撤去は Issue #73、滑らかな遷移は Issue #103)。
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
 * キュー進行時のアニメーション (Issue #103):
 * - キューが 1 つ進む (スポーン) と、旧 1 つ目はパネルから落下ブロックの
 *   スポーン位置まで連続して飛び、旧 2 つ目は位置・サイズ・alpha を
 *   補間しながら 1 つ目へ昇格し、新しい 2 つ目は少し下・透明から
 *   定位置へ入ってくる。補間計算は純粋関数モジュール
 *   `src/game/nextAnimation.ts` が担い、本クラスはポーズの適用だけを行う。
 * - 飛行の到達点は {@link NextPanel.setSpawnTarget} で注入される
 *   スポーン位置ポーズで、実物の fallingBlock 描画 (BoardRenderer) が
 *   現れる位置・サイズと一致する。飛行中は PlayerBoard が BoardRenderer
 *   側の fallingBlock 描画を抑止し、飛行完了と同時に抑止を解くことで
 *   ジャンプのない引き継ぎにする。
 * - 駆動は PlayerBoard.update からの {@link NextPanel.update} 呼び出し
 *   のみで、Ticker への購読は持たない (破棄時に漏れる購読が無い)。
 * - アニメーション中に次のキュー変化が来たら、現在のアニメーションを
 *   終端ポーズへ即座に確定 (スナップ) させてから新しい変化を評価する
 *   ため、ポーズが破綻したり値が取り残されたりしない。
 *
 * GameState は参照するだけで mutate しない。
 */
import { Container, Graphics, Sprite, Text } from 'pixi.js'
import type { BlockValue } from '../types/GameState'
import { BLOCK_COLORS, UI_TEXT_PRIMARY } from '../constants/colors'
import { getGlassBlockTexture } from './effects/glassBlock'
import {
  animationProgress,
  enteringSecondPose,
  queueAdvancePoses,
  type PreviewPose,
} from '../game/nextAnimation'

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

/** 1 つ目の定位置ポーズ (Issue #103)。 */
const FIRST_POSE: PreviewPose = {
  x: 0,
  y: FIRST_PREVIEW_TOP_PX,
  size: NEXT_SIZE_PX,
  alpha: 1,
}
/** 2 つ目の定位置ポーズ。1 つ目の 40px 幅の中で中央寄せ (x=4)。 */
const SECOND_POSE: PreviewPose = {
  x: (NEXT_SIZE_PX - NEXT2_SIZE_PX) / 2,
  y: SECOND_PREVIEW_TOP_PX,
  size: NEXT2_SIZE_PX,
  alpha: 0.85,
}

/** プレビュー 1 個ぶんの表示オブジェクト一式。 */
interface PreviewTrio {
  sprite: Sprite
  fallback: Graphics
  text: Text
  /** 数字テキストのフォントサイズの基準になる一辺 [px] (ポーズの拡縮率の分母)。 */
  baseSize: number
  /** フォールバック Graphics に最後に描いた一辺 [px] (再描画判定用)。 */
  fallbackDrawnSize: number
  /** ガラススプライト経路が使えるか (setValue で確定する)。 */
  useTexture: boolean
  /** 現在表示中の値 (フォールバック再描画の色引き用)。 */
  value: BlockValue | null
}

type AnimationKind = 'advance' | 'enterSecond'

interface PanelAnimation {
  kind: AnimationKind
  elapsedMs: number
}

export class NextPanel extends Container {
  private readonly nextSprite: Sprite
  private readonly next2Sprite: Sprite
  private readonly nextFallback: Graphics
  private readonly next2Fallback: Graphics
  private readonly nextText: Text
  private readonly next2Text: Text
  /** 飛行用 (旧 1 つ目) の表示一式。アニメーション中だけ見える。 */
  private readonly flySprite: Sprite
  private readonly flyFallback: Graphics
  private readonly flyText: Text
  private readonly slot1: PreviewTrio
  private readonly slot2: PreviewTrio
  private readonly fly: PreviewTrio
  /** 現在表示中のキュー (差し替え判定用)。 */
  private shown: [BlockValue, BlockValue] | null = null
  /** 進行中のアニメーション。null = 静止。 */
  private animation: PanelAnimation | null = null
  /**
   * 飛行の到達点 (パネルローカル座標)。PlayerBoard がスポーン位置から
   * 導出して注入する。未注入時は 1 つ目の定位置 (その場で消える飛行)。
   */
  private spawnPose: PreviewPose = { ...FIRST_POSE }

  constructor() {
    super()
    const slot1 = this.makeTrio(NEXT_SIZE_PX)
    this.nextSprite = slot1.sprite
    this.nextFallback = slot1.fallback
    this.nextText = slot1.text
    this.slot1 = {
      sprite: this.nextSprite,
      fallback: this.nextFallback,
      text: this.nextText,
      baseSize: slot1.baseSize,
      fallbackDrawnSize: 0,
      useTexture: false,
      value: null,
    }
    const slot2 = this.makeTrio(NEXT2_SIZE_PX)
    this.next2Sprite = slot2.sprite
    this.next2Fallback = slot2.fallback
    this.next2Text = slot2.text
    this.slot2 = {
      sprite: this.next2Sprite,
      fallback: this.next2Fallback,
      text: this.next2Text,
      baseSize: slot2.baseSize,
      fallbackDrawnSize: 0,
      useTexture: false,
      value: null,
    }
    // 飛行用は生成だけしておき、飛行が始まるまで子に加えない
    // (静止時の表示オブジェクト構成は従来の 2 プレビューのままにする)。
    // 飛行開始時に最後へ足して最前面に描く。
    const fly = this.makeTrio(NEXT_SIZE_PX, false)
    this.flySprite = fly.sprite
    this.flyFallback = fly.fallback
    this.flyText = fly.text
    this.fly = {
      sprite: this.flySprite,
      fallback: this.flyFallback,
      text: this.flyText,
      baseSize: fly.baseSize,
      fallbackDrawnSize: 0,
      useTexture: false,
      value: null,
    }
    this.setTrioPose(this.slot1, FIRST_POSE)
    this.setTrioPose(this.slot2, SECOND_POSE)
    this.setTrioPose(this.fly, FIRST_POSE)
    this.refreshTrioVisibility(this.fly, false)
  }

  /** 飛行用プレビューが子として付いているか。 */
  private flyAttached = false

  /** 飛行用プレビューを最前面の子として付ける (冪等)。 */
  private attachFly(): void {
    if (this.flyAttached) return
    this.addChild(this.flySprite, this.flyFallback, this.flyText)
    this.flyAttached = true
  }

  /** 飛行用プレビューを子から外す (冪等)。破棄はしない (再利用する)。 */
  private detachFly(): void {
    if (!this.flyAttached) return
    this.removeChild(this.flySprite, this.flyFallback, this.flyText)
    this.flyAttached = false
  }

  /**
   * 飛行の到達点 (落下ブロックのスポーン位置、パネルローカル座標) を
   * 設定する。実物の fallingBlock が現れる位置・サイズと一致させること
   * (引き継ぎ時にジャンプが出ないための契約)。
   */
  setSpawnTarget(pose: PreviewPose): void {
    this.spawnPose = { ...pose }
  }

  /** 旧 1 つ目の飛行が進行中か (PlayerBoard の描画抑止判定用)。 */
  isFlightActive(): boolean {
    return this.animation?.kind === 'advance'
  }

  /**
   * 表示キューを更新する。値が変わっていない場合は何もしない。
   * `nextBlocks[0]` = 次に落ちるブロック、`nextBlocks[1]` = その次のブロック。
   *
   * 変化の種類で遷移が決まる:
   * - 初回表示: アニメーションなしで即座に定位置へ置く。
   * - キュー進行 (旧 2 つ目が新 1 つ目になる): 飛行 + 昇格 + 入場の
   *   アニメーションを開始する。
   * - 1 つ目が同じで 2 つ目だけ変化: 2 つ目の入場だけをアニメーションする。
   * - それ以外 (無関係な局面への差し替え): 即座に定位置へ置く。
   */
  setQueue(nextBlocks: readonly BlockValue[]): void {
    const first = nextBlocks[0]
    const second = nextBlocks[1]
    if (first === undefined || second === undefined) return
    if (this.shown && this.shown[0] === first && this.shown[1] === second)
      return
    const prev = this.shown
    this.shown = [first, second]
    if (prev === null) {
      this.placeStatic(first, second)
      return
    }
    // 進行中のアニメーションは終端ポーズへ確定させてから新しい変化を
    // 評価する (割り込みでポーズ・値が中途半端に残らないように)。
    if (this.animation) this.finishAnimation()
    if (prev[1] === first && prev[0] !== first) {
      // キュー進行: 旧 1 つ目が飛び、旧 2 つ目 (= 新 1 つ目) が昇格し、
      // 新 2 つ目が入ってくる。
      this.setTrioValue(this.fly, prev[0])
      this.setTrioValue(this.slot1, first)
      this.setTrioValue(this.slot2, second)
      this.animation = { kind: 'advance', elapsedMs: 0 }
      this.applyAnimationPoses(0)
      return
    }
    if (prev[0] === first) {
      // 2 つ目だけの差し替え: 入場のみアニメーションする。
      this.setTrioValue(this.slot2, second)
      this.animation = { kind: 'enterSecond', elapsedMs: 0 }
      this.applyAnimationPoses(0)
      return
    }
    this.placeStatic(first, second)
  }

  /**
   * アニメーションを 1 フレーム進める。PlayerBoard.update から毎フレーム
   * 呼ばれる前提で、Ticker への自己購読はしない。
   */
  update(deltaMS: number): void {
    if (!this.animation) return
    this.animation.elapsedMs += Math.max(deltaMS, 0)
    const progress = animationProgress(this.animation.elapsedMs)
    if (progress >= 1) {
      this.finishAnimation()
      return
    }
    this.applyAnimationPoses(progress)
  }

  /** 破棄時はアニメーション状態を捨てる (購読は持たないため解除不要)。 */
  override destroy(options?: Parameters<Container['destroy']>[0]): void {
    this.animation = null
    // 子に付いていない飛行用プレビューは親の destroy では破棄されない
    // ため、ここで明示的に破棄する (付いている場合は super 側で破棄済み)。
    const flyWasAttached = this.flyAttached
    super.destroy(options)
    if (!flyWasAttached) {
      this.fly.sprite.destroy()
      this.fly.fallback.destroy()
      this.fly.text.destroy()
    }
  }

  /** アニメーションなしで両プレビューを定位置へ置く。 */
  private placeStatic(first: BlockValue, second: BlockValue): void {
    this.animation = null
    this.setTrioValue(this.slot1, first)
    this.setTrioPose(this.slot1, FIRST_POSE)
    this.setTrioValue(this.slot2, second)
    this.setTrioPose(this.slot2, SECOND_POSE)
    this.refreshTrioVisibility(this.fly, false)
    this.detachFly()
  }

  /** 進行中アニメーションを終端ポーズへ確定させる。 */
  private finishAnimation(): void {
    this.animation = null
    this.setTrioPose(this.slot1, FIRST_POSE)
    this.setTrioPose(this.slot2, SECOND_POSE)
    this.refreshTrioVisibility(this.fly, false)
    this.detachFly()
  }

  /** 現在のアニメーション種別に応じたポーズを全プレビューへ適用する。 */
  private applyAnimationPoses(progress: number): void {
    if (!this.animation) return
    if (this.animation.kind === 'advance') {
      const poses = queueAdvancePoses(
        progress,
        FIRST_POSE,
        SECOND_POSE,
        this.spawnPose
      )
      this.attachFly()
      this.refreshTrioVisibility(this.fly, true)
      this.setTrioPose(this.fly, poses.flying)
      this.setTrioPose(this.slot1, poses.promoted)
      this.setTrioPose(this.slot2, poses.entering)
      return
    }
    // enterSecond: 1 つ目は定位置のまま、2 つ目だけが入ってくる。
    this.setTrioPose(this.slot1, FIRST_POSE)
    this.setTrioPose(this.slot2, enteringSecondPose(progress, SECOND_POSE))
  }

  /** プレビュー一式を生成する。`attach` のときだけ子にも加える。 */
  private makeTrio(baseSize: number, attach = true): PreviewTrio {
    const sprite = new Sprite()
    if (attach) this.addChild(sprite)
    const fallback = new Graphics()
    if (attach) this.addChild(fallback)
    const text = makeBlockText(baseSize)
    if (attach) this.addChild(text)
    return {
      sprite,
      fallback,
      text,
      baseSize,
      fallbackDrawnSize: 0,
      useTexture: false,
      value: null,
    }
  }

  /**
   * プレビューの中身 (値) を差し替える。ガラススプライトが使える環境では
   * スプライト、使えない環境 (jsdom 等) では Graphics + 数字にフォールバック。
   * 位置・サイズ・alpha はポーズ側 ({@link NextPanel.setTrioPose}) が担う。
   */
  private setTrioValue(trio: PreviewTrio, value: BlockValue): void {
    trio.value = value
    const texture = getGlassBlockTexture(value)
    trio.useTexture = texture !== null
    if (texture) {
      trio.sprite.texture = texture
    } else {
      // フォールバックの図形はポーズ適用時に現在のサイズで描き直す。
      trio.fallbackDrawnSize = 0
      trio.text.text = String(value)
    }
    // 飛行用の可視性はアニメーション側が管理する。
    if (trio !== this.fly) this.refreshTrioVisibility(trio, true)
  }

  /** 経路 (テクスチャ / フォールバック) と有効無効から可視性を決める。 */
  private refreshTrioVisibility(trio: PreviewTrio, active: boolean): void {
    trio.sprite.visible = active && trio.useTexture
    trio.fallback.visible = active && !trio.useTexture
    trio.text.visible = active && !trio.useTexture
  }

  /**
   * ポーズ (位置・サイズ・alpha) をプレビュー一式へ適用する。
   * 階層付けの alpha は Sprite 経路とフォールバック経路 (Graphics + 数字
   * Text) の双方に同じ値で適用する (2 つ目は 0.85、1 つ目は 1)。
   */
  private setTrioPose(trio: PreviewTrio, pose: PreviewPose): void {
    trio.sprite.x = pose.x
    trio.sprite.y = pose.y
    trio.sprite.width = pose.size
    trio.sprite.height = pose.size
    trio.sprite.alpha = pose.alpha
    trio.fallback.x = pose.x
    trio.fallback.y = pose.y
    trio.fallback.alpha = pose.alpha
    if (
      !trio.useTexture &&
      trio.value !== null &&
      trio.fallbackDrawnSize !== pose.size
    ) {
      // フォールバック図形はサイズ込みで描くため、サイズが変わったら
      // 描き直す (アニメーション中は毎フレーム変わりうるが 1 矩形のみ)。
      trio.fallback.clear()
      trio.fallback
        .roundRect(0, 0, pose.size, pose.size, 8)
        .fill({ color: BLOCK_COLORS[trio.value] })
      trio.fallbackDrawnSize = pose.size
    }
    trio.text.x = pose.x + pose.size / 2
    trio.text.y = pose.y + pose.size / 2
    trio.text.alpha = pose.alpha
    const scale = pose.size / trio.baseSize
    trio.text.scale.set(scale)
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
