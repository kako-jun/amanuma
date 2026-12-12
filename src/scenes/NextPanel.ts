/**
 * Next 表示パネル (Issue #68、ラベル撤去は Issue #73、滑らかな遷移は
 * Issue #103、ピース化は Issue #110)。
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
 * キュー進行時のアニメーション (Issue #103):
 * - キューが 1 つ進む (スポーン) と、旧 1 つ目はパネルから落下ピースの
 *   スポーン位置まで連続して飛び、旧 2 つ目は位置・サイズ・alpha を
 *   補間しながら 1 つ目へ昇格し、新しい 2 つ目は少し下・透明から
 *   定位置へ入ってくる。補間計算は純粋関数モジュール
 *   `src/game/nextAnimation.ts` が担い、本クラスはポーズの適用だけを行う。
 *   飛行するのも昇格・入場するのもピース全体で、各セルの相対配置は
 *   ポーズの枠内レイアウト (バウンディングボックスの中央寄せ) で保たれる。
 * - 「キューが進んだ」ことはピースの内容からは推測せず、
 *   {@link NextPanel.setQueue} の `advanced` シグナルで明示的に受け取る
 *   (内容だけでは同値ピース同士の進行と、同値の書き換えを区別できないため)。
 * - 飛行の到達点は {@link NextPanel.setSpawnTarget} で注入される
 *   スポーン位置ポーズで、実物の fallingBlock が現れるセル位置・サイズを
 *   (最後に完了した draw 時点の描画位置として) 追う。到達点は毎フレーム注入し直され、飛行中にプレイヤーが列を
 *   動かしても飛行は現在の列へ追随する。到達点が飛行中に変わったら、
 *   飛行区間をリベースする (現在のポーズを新しい区間の始点にし、残り
 *   時間で新しい到達点へ補間し直す) ため、ポーズが単一フレームで跳ぶ
 *   ことはない (Issue #103 レビュー round 2 should-1)。落下ブロックが
 *   飛行中にロックされた場合は PlayerBoard が {@link NextPanel.cancelFlight}
 *   を呼び、飛行と描画抑止はその場で終わる (round 2 should-2)。到達点は BoardRenderer が
 *   落下ブロックを実際に描く位置 (バネ追随 + sin 横揺れ (±2.4px)
 *   込み) から導かれるため、引き継ぎは最後に完了した draw 時点の
 *   描画ブロックを追う (レビュー S-1)。完了フレームで新たにステップ
 *   した描画位置との間には、最終フレーム (群) の移動量ぶん以下の
 *   残差が残りうる。飛行中は PlayerBoard が
 *   BoardRenderer 側の fallingBlock 描画を抑止し、飛行完了と同時に
 *   抑止を解くことで二重表示のない引き継ぎにする。
 * - 駆動は PlayerBoard.update からの {@link NextPanel.update} 呼び出し
 *   のみで、Ticker への購読は持たない (破棄時に漏れる購読が無い)。
 * - アニメーション中に次のキュー変化が来たら、現在のアニメーションを
 *   終端ポーズへ即座に確定 (スナップ) させてから新しい変化を評価する
 *   ため、ポーズが破綻したり値が取り残されたりしない。
 *
 * GameState は参照するだけで mutate しない。
 */
import { Container, Graphics, Sprite, Text } from 'pixi.js'
import type { BlockValue, QueuedPiece } from '../types/GameState'
import { BLOCK_COLORS, UI_TEXT_PRIMARY } from '../constants/colors'
import { getGlassBlockTexture } from './effects/glassBlock'
import {
  NEXT_QUEUE_ANIMATION_MS,
  animationProgress,
  clamp01,
  easeOutCubic,
  enteringSecondPose,
  interpolatePose,
  queueAdvancePoses,
  type PreviewPose,
} from '../game/nextAnimation'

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

/** 1 セル分のプレビュー表示物 (ガラス / フォールバック / 数字)。 */
interface CellPreview {
  sprite: Sprite
  fallback: Graphics
  text: Text
  /** フォールバック Graphics に最後に描いた一辺 [px] (再描画判定用)。 */
  fallbackDrawnSize: number
  /** ガラススプライト経路が使えるか (値の差し替えで確定する)。 */
  useTexture: boolean
  /** 現在表示中の値 (フォールバック再描画の色引き用)。 */
  value: BlockValue | null
}

/**
 * プレビュー 1 個 (ピース 1 つ) ぶんの表示オブジェクト一式。
 *
 * `cells[0]` がアンカーセルで、`sprite` / `fallback` / `text` /
 * `fallbackDrawnSize` / `value` はアンカーセルへの別名として公開する
 * (1 セルピースではピース = アンカーセルそのものになり、Issue #103
 * 時点の PreviewTrio と完全に同じ観測形になる)。アンカー以外のセルは
 * 必要になった時点で `cells` へ遅延生成する (最大でピースのセル数ぶん)。
 */
class PreviewPiece {
  readonly cells: CellPreview[] = []
  /** 現在表示中のピース。null = 未表示。 */
  piece: QueuedPiece | null = null

  constructor(
    /** 数字テキストのフォントサイズの基準になる一辺 [px] (ポーズの拡縮率の分母)。 */
    readonly baseSize: number
  ) {
    this.cells.push({
      sprite: new Sprite(),
      fallback: new Graphics(),
      text: makeBlockText(baseSize),
      fallbackDrawnSize: 0,
      useTexture: false,
      value: null,
    })
  }

  get sprite(): Sprite {
    return this.cells[0].sprite
  }

  get fallback(): Graphics {
    return this.cells[0].fallback
  }

  get text(): Text {
    return this.cells[0].text
  }

  get fallbackDrawnSize(): number {
    return this.cells[0].fallbackDrawnSize
  }

  get value(): BlockValue | null {
    return this.cells[0].value
  }
}

type AnimationKind = 'advance' | 'enterSecond'

interface PanelAnimation {
  kind: AnimationKind
  elapsedMs: number
  /**
   * 飛行区間の始点ポーズ (advance のみ、Issue #103 レビュー round 2
   * should-1)。飛行開始時は 1 つ目の定位置ポーズ。到達点が飛行中に
   * 変わるたびに、その時点の飛行ポーズへリベースされる。
   */
  flyFrom?: PreviewPose
  /** 飛行区間が始まった経過時間 [ms] (advance のみ)。リベースで更新される。 */
  flySegmentStartMs?: number
}

export class NextPanel extends Container {
  private readonly slot1: PreviewPiece
  private readonly slot2: PreviewPiece
  /** 飛行用 (旧 1 つ目) の表示一式。アニメーション中だけ見える。 */
  private readonly fly: PreviewPiece
  /** 現在表示中のキュー (差し替え判定用)。 */
  private shown: [QueuedPiece, QueuedPiece] | null = null
  /** shown の署名 (shape + セル列)。同値判定に使う。 */
  private shownSignature: string | null = null
  /** 進行中のアニメーション。null = 静止。 */
  private animation: PanelAnimation | null = null
  /**
   * 飛行の到達点 (パネルローカル座標)。PlayerBoard が落下ピースの
   * 描画位置から導出して注入する。未注入時は 1 つ目の定位置 (その場で
   * 消える飛行)。
   */
  private spawnPose: PreviewPose = { ...FIRST_POSE }
  /**
   * 飛行用プレビューへ最後に適用したポーズ (Issue #103 レビュー round 2
   * should-1)。到達点のリターゲット時に、このポーズを新しい飛行区間の
   * 始点としてリベースするために保持する。
   */
  private flyPose: PreviewPose = { ...FIRST_POSE }

  constructor() {
    super()
    this.slot1 = this.makePiece(NEXT_SIZE_PX)
    this.slot2 = this.makePiece(NEXT2_SIZE_PX)
    // 飛行用は生成だけしておき、飛行が始まるまで子に加えない
    // (静止時の表示オブジェクト構成は従来の 2 プレビューのままにする)。
    // 飛行開始時に最後へ足して最前面に描く。
    this.fly = this.makePiece(NEXT_SIZE_PX, false)
    this.setPiecePose(this.slot1, FIRST_POSE)
    this.setPiecePose(this.slot2, SECOND_POSE)
    this.setPiecePose(this.fly, FIRST_POSE)
    this.refreshPieceVisibility(this.fly, false)
  }

  /** 飛行用プレビューが子として付いているか。 */
  private flyAttached = false

  /** 飛行用プレビューを最前面の子として付ける (冪等)。 */
  private attachFly(): void {
    if (this.flyAttached) return
    for (const cell of this.fly.cells) {
      this.addChild(cell.sprite, cell.fallback, cell.text)
    }
    this.flyAttached = true
  }

  /** 飛行用プレビューを子から外す (冪等)。破棄はしない (再利用する)。 */
  private detachFly(): void {
    if (!this.flyAttached) return
    for (const cell of this.fly.cells) {
      this.removeChild(cell.sprite, cell.fallback, cell.text)
    }
    this.flyAttached = false
  }

  /**
   * 飛行の到達点 (落下ピースの描画位置、パネルローカル座標) を
   * 設定する。実物の fallingBlock が現れる位置・サイズを、最後に
   * 完了した draw 時点の描画位置として渡すこと (引き継ぎ時の差を
   * バネ遅れではなく最終フレーム (群) の移動量以下に収めるための
   * 契約。最終フレーム (群) 分の移動差は残りうる)。
   *
   * 飛行中でも差し替え可能で、ポーズ適用のたびに最新の到達点を読むため、
   * そのままリターゲットになる。PlayerBoard は毎フレーム、落下ピースの
   * 描画位置から導いた到達点を注入し直す: 空中フェーズ
   * (2000ms) の間にプレイヤーが列を動かしても、飛行 (300ms) は実際に
   * ブロックが描かれている位置へ着地する (Issue #103 レビュー should-1)。
   *
   * 到達点が実際に変わった場合は飛行区間をリベースする (Issue #103
   * レビュー round 2 should-1): 現在の飛行ポーズを新しい区間の始点とし、
   * アニメーションの残り時間で新しい到達点へ補間し直す。これにより
   * リターゲット前後でポーズは連続し、単一フレームの跳びは起きない。
   * 昇格・入場の 2 ポーズは元のタイムラインのまま変わらない。同一ポーズの
   * 再注入 (PlayerBoard の毎フレーム注入) ではリベースしない。
   */
  setSpawnTarget(pose: PreviewPose): void {
    const next = { ...pose }
    if (
      this.animation?.kind === 'advance' &&
      (next.x !== this.spawnPose.x ||
        next.y !== this.spawnPose.y ||
        next.size !== this.spawnPose.size ||
        next.alpha !== this.spawnPose.alpha)
    ) {
      this.animation.flyFrom = { ...this.flyPose }
      this.animation.flySegmentStartMs = this.animation.elapsedMs
    }
    this.spawnPose = next
  }

  /** 旧 1 つ目の飛行が進行中か (PlayerBoard の描画抑止判定用)。 */
  isFlightActive(): boolean {
    return this.animation?.kind === 'advance'
  }

  /**
   * 進行中の飛行だけを即座に終了し、両スロットを定位置へ戻す
   * (Issue #103 レビュー round 2 should-2)。
   *
   * 落下ブロックが飛行中にロックされた (ハードドロップ等) 場合に
   * PlayerBoard から呼ばれる。ロックされたブロックは確定セルとして
   * 描かれるため、飛行プレビューが飛び続けると同じブロックが二重に
   * 見えてしまう。飛行中でない場合 (静止・enterSecond) は何もしない。
   */
  cancelFlight(): void {
    if (this.animation?.kind !== 'advance') return
    this.finishAnimation()
  }

  /**
   * 表示キューを更新する。内容が変わっていない場合は何もしない。
   * `nextBlocks[0]` = 次に落ちるピース、`nextBlocks[1]` = その次のピース。
   *
   * キュー進行 (スポーン) の判定は内容からは推測しない (Issue #103 レビュー
   * must-1)。同値ピース同士 (`[p, p] → [p, p]`) のように内容だけでは
   * 進行と区別できないケースがあり、逆にスポーンでない書き換えが偶然
   * 進行パターンに一致すると誤って飛行してしまうため、進行は呼び出し側が
   * `options.advanced` で明示的に伝える。PlayerBoard は spawnNextBlock が
   * 実際にキューを進めたとき (新しい fallingBlock が現れたとき) だけ
   * `advanced: true` を渡す。
   *
   * 変化の種類で遷移が決まる:
   * - 初回表示: アニメーションなしで即座に定位置へ置く。防御的な
   *   分岐として、完全なキューが一度も表示されていない
   *   (`shown === null`) 状態で進行シグナルが来た場合も同様に静的に
   *   置く — 進行前のキューの 1 つ目 (飛ぶはずのピース) がパネル側に
   *   存在しないためである。正常な状態では到達しない分岐である。
   * - キュー進行 (`advanced: true`): 内容の組み合わせによらず、飛行 + 昇格 +
   *   入場のアニメーションを開始する。キュー内容が前回と同一
   *   (`[p, p] → [p, p]`) でも開始する。
   * - 1 つ目が同じで 2 つ目だけ変化 (シグナルなし): 2 つ目の入場だけを
   *   アニメーションする。
   * - それ以外 (無関係な局面への差し替え): 即座に定位置へ置く。
   *   内容がたまたま進行パターンに見えても、シグナルが無ければ飛ばない。
   *
   * 同じキューの再設定 (PlayerBoard が毎フレーム呼ぶ) は、シグナルが
   * 無ければ何もしないため、進行中のアニメーションは再始動しない。
   * 同値判定はピースの署名 (shape + セル列) で行う (Issue #110)。
   */
  setQueue(
    nextBlocks: readonly QueuedPiece[],
    options: { advanced?: boolean } = {}
  ): void {
    const first = nextBlocks[0]
    const second = nextBlocks[1]
    if (first === undefined || second === undefined) return
    const signature = pieceSignature(first) + '|' + pieceSignature(second)
    if (
      this.shown !== null &&
      this.shownSignature === signature &&
      !options.advanced
    )
      return
    const prev = this.shown
    const prevFirstSignature = prev !== null ? pieceSignature(prev[0]) : null
    this.shown = [first, second]
    this.shownSignature = signature
    if (prev === null) {
      this.placeStatic(first, second)
      return
    }
    // 進行中のアニメーションは終端ポーズへ確定させてから新しい変化を
    // 評価する (割り込みでポーズ・内容が中途半端に残らないように)。
    if (this.animation) this.finishAnimation()
    if (options.advanced) {
      // キュー進行: 旧 1 つ目が飛び、旧 2 つ目 (= 新 1 つ目) が昇格し、
      // 新 2 つ目が入ってくる。内容が全て同じでも飛ぶ (シグナルが根拠)。
      this.setPieceValue(this.fly, prev[0])
      this.setPieceValue(this.slot1, first)
      this.setPieceValue(this.slot2, second)
      this.animation = {
        kind: 'advance',
        elapsedMs: 0,
        flyFrom: { ...FIRST_POSE },
        flySegmentStartMs: 0,
      }
      this.applyAnimationPoses(0)
      return
    }
    if (prevFirstSignature === pieceSignature(first)) {
      // 2 つ目だけの差し替え: 入場のみアニメーションする。
      this.setPieceValue(this.slot2, second)
      this.animation = { kind: 'enterSecond', elapsedMs: 0 }
      this.applyAnimationPoses(0)
      return
    }
    this.placeStatic(first, second)
  }

  /**
   * キューを過不足なくそのまま表示する (Issue #199 レビュー should-1)。
   *
   * リプレイ専用: 記録が尽きてキューが 0 / 1 個になった局面では、
   * ライブ用の {@link setQueue} は要素不足を no-op で弾くため、前の
   * 局面のピースが表示に残ってしまう (記録に無いピースの捏造になる)。
   * こちらは不足分のスロットを隠し、表示を記録へ一致させる。
   * 2 個揃っている場合は通常の差し替えへ委ねる。ライブ経路は
   * 従来通り setQueue だけを使う (こちらは呼ばない)。
   */
  setQueueExact(nextBlocks: readonly QueuedPiece[]): void {
    const first = nextBlocks[0]
    const second = nextBlocks[1]
    if (first !== undefined && second !== undefined) {
      this.setQueue(nextBlocks)
      return
    }
    this.animation = null
    this.shown = null
    this.shownSignature = null
    this.flyPose = { ...FIRST_POSE }
    this.refreshPieceVisibility(this.fly, false)
    this.detachFly()
    if (first !== undefined) {
      this.setPieceValue(this.slot1, first)
      this.setPiecePose(this.slot1, FIRST_POSE)
    } else {
      this.hidePiece(this.slot1)
    }
    this.hidePiece(this.slot2)
  }

  /** プレビューを空にして全セルを隠す。 */
  private hidePiece(piece: PreviewPiece): void {
    piece.piece = null
    this.refreshPieceVisibility(piece, false)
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

  /** destroy 済みか (二重 destroy のガード、Issue #103 レビュー nit-2)。 */
  private destroyDone = false

  /**
   * 破棄時はアニメーション状態を捨てる (購読は持たないため解除不要)。
   *
   * 自前のプレビュー一式 (両スロット + 飛行用、全セル分) は、
   * `{ children: true }` の有無によらずここで明示的に破棄する
   * (Issue #103 レビュー nit-2)。
   * 飛行用は子に付いていないことがあり、スロットも children フラグなしの
   * destroy では親から外れるだけで破棄されないため、super に委ねない。
   * 明示破棄で各オブジェクトは親から外れるため、その後の
   * super.destroy({ children: true }) が二重に破棄することはない。
   * destroy 自体も冪等で、二度目の呼び出しは何もしない。
   */
  override destroy(options?: Parameters<Container['destroy']>[0]): void {
    if (this.destroyDone) return
    this.destroyDone = true
    this.animation = null
    for (const piece of [this.slot1, this.slot2, this.fly]) {
      for (const cell of piece.cells) {
        cell.sprite.destroy()
        cell.fallback.destroy()
        cell.text.destroy()
      }
    }
    this.flyAttached = false
    super.destroy(options)
  }

  /** アニメーションなしで両プレビューを定位置へ置く。 */
  private placeStatic(first: QueuedPiece, second: QueuedPiece): void {
    this.animation = null
    this.flyPose = { ...FIRST_POSE }
    this.setPieceValue(this.slot1, first)
    this.setPiecePose(this.slot1, FIRST_POSE)
    this.setPieceValue(this.slot2, second)
    this.setPiecePose(this.slot2, SECOND_POSE)
    this.refreshPieceVisibility(this.fly, false)
    this.detachFly()
  }

  /** 進行中アニメーションを終端ポーズへ確定させる。 */
  private finishAnimation(): void {
    this.animation = null
    this.flyPose = { ...FIRST_POSE }
    this.setPiecePose(this.slot1, FIRST_POSE)
    this.setPiecePose(this.slot2, SECOND_POSE)
    this.refreshPieceVisibility(this.fly, false)
    this.detachFly()
  }

  /** 現在のアニメーション種別に応じたポーズを全プレビューへ適用する。 */
  private applyAnimationPoses(progress: number): void {
    if (!this.animation) return
    if (this.animation.kind === 'advance') {
      // 昇格・入場は元のタイムライン (全体の進行率) のまま。
      const poses = queueAdvancePoses(
        progress,
        FIRST_POSE,
        SECOND_POSE,
        this.spawnPose
      )
      // 飛行だけは区間ベースで計算する (Issue #103 レビュー round 2
      // should-1): 区間の始点 (リベースで更新される) から現在の到達点へ、
      // 残り時間に対する区間進行率を easeOutCubic して補間する。リベース
      // が無ければ区間 = 全体となり、従来の queueAdvancePoses の飛行と
      // 完全に一致する。
      const segmentStartMs = this.animation.flySegmentStartMs ?? 0
      const segmentDurationMs = NEXT_QUEUE_ANIMATION_MS - segmentStartMs
      const segmentProgress =
        segmentDurationMs <= 0
          ? 1
          : clamp01(
              (this.animation.elapsedMs - segmentStartMs) / segmentDurationMs
            )
      const flying = interpolatePose(
        this.animation.flyFrom ?? FIRST_POSE,
        this.spawnPose,
        easeOutCubic(segmentProgress)
      )
      this.flyPose = flying
      this.attachFly()
      this.refreshPieceVisibility(this.fly, true)
      this.setPiecePose(this.fly, flying)
      this.setPiecePose(this.slot1, poses.promoted)
      this.setPiecePose(this.slot2, poses.entering)
      return
    }
    // enterSecond: 1 つ目は定位置のまま、2 つ目だけが入ってくる。
    this.setPiecePose(this.slot1, FIRST_POSE)
    this.setPiecePose(this.slot2, enteringSecondPose(progress, SECOND_POSE))
  }

  /**
   * プレビュー一式を生成する。`attach` のときだけアンカーセルを子にも加える
   * (アンカー以外のセルは値の差し替え時に遅延生成する。飛行用は
   * attachFly / detachFly が現在のセル列をまとめて着脱する)。
   */
  private makePiece(baseSize: number, attach = true): PreviewPiece {
    const piece = new PreviewPiece(baseSize)
    if (attach) {
      const anchor = piece.cells[0]
      this.addChild(anchor.sprite, anchor.fallback, anchor.text)
    }
    return piece
  }

  /** プレビューのセル表示物を `count` 個まで確保する (遅延生成)。 */
  private ensureCells(piece: PreviewPiece, count: number): void {
    while (piece.cells.length < count) {
      const cell: CellPreview = {
        sprite: new Sprite(),
        fallback: new Graphics(),
        text: makeBlockText(piece.baseSize),
        fallbackDrawnSize: 0,
        useTexture: false,
        value: null,
      }
      piece.cells.push(cell)
      // スロットのセルは常時表示が前提なので即座に子へ足す。飛行用は
      // attachFly がまとめて着脱するため、飛行中 (attach 済み) のときだけ
      // 追随して足す。
      if (piece !== this.fly || this.flyAttached) {
        this.addChild(cell.sprite, cell.fallback, cell.text)
      }
    }
  }

  /**
   * プレビューの中身 (ピース) を差し替える。ガラススプライトが使える環境では
   * スプライト、使えない環境 (jsdom 等) では Graphics + 数字にフォールバック。
   * 位置・サイズ・alpha はポーズ側 ({@link NextPanel.setPiecePose}) が担う。
   */
  private setPieceValue(piece: PreviewPiece, value: QueuedPiece): void {
    piece.piece = value
    this.ensureCells(piece, value.cells.length)
    for (let i = 0; i < piece.cells.length; i++) {
      const cell = piece.cells[i]
      const pieceCell = value.cells[i]
      if (pieceCell === undefined) {
        // 今回使わないセルは値を消して隠す (可視性は refresh 側)。
        cell.value = null
        continue
      }
      cell.value = pieceCell.value
      const texture = getGlassBlockTexture(pieceCell.value)
      cell.useTexture = texture !== null
      if (texture) {
        cell.sprite.texture = texture
      } else {
        // フォールバックの図形はポーズ適用時に現在のサイズで描き直す。
        cell.fallbackDrawnSize = 0
        cell.text.text = String(pieceCell.value)
      }
    }
    // 飛行用の可視性はアニメーション側が管理する。
    if (piece !== this.fly) this.refreshPieceVisibility(piece, true)
  }

  /** 経路 (テクスチャ / フォールバック) と有効無効から可視性を決める。 */
  private refreshPieceVisibility(piece: PreviewPiece, active: boolean): void {
    const cellCount = piece.piece?.cells.length ?? 0
    for (let i = 0; i < piece.cells.length; i++) {
      const cell = piece.cells[i]
      const on = active && i < cellCount
      cell.sprite.visible = on && cell.useTexture
      cell.fallback.visible = on && !cell.useTexture
      cell.text.visible = on && !cell.useTexture
    }
  }

  /**
   * ポーズ (位置・サイズ・alpha) をプレビュー一式へ適用する。
   *
   * ポーズの枠 (size の正方形) 内にピースのバウンディングボックスが
   * 収まるようセルサイズを決め、枠内で中央寄せする (Issue #110)。
   * 1 セルピースではセル = 枠そのものになり、Issue #103 時点の
   * PreviewTrio へのポーズ適用と完全に一致する。
   * 階層付けの alpha は Sprite 経路とフォールバック経路 (Graphics + 数字
   * Text) の双方に同じ値で適用する (2 つ目は 0.85、1 つ目は 1)。
   */
  private setPiecePose(piece: PreviewPiece, pose: PreviewPose): void {
    const cells = piece.piece?.cells ?? [
      { value: 0 as BlockValue, dCol: 0, dRow: 0 },
    ]
    const minDCol = Math.min(...cells.map(c => c.dCol))
    const maxDCol = Math.max(...cells.map(c => c.dCol))
    const minDRow = Math.min(...cells.map(c => c.dRow))
    const maxDRow = Math.max(...cells.map(c => c.dRow))
    const boxCols = maxDCol - minDCol + 1
    const boxRows = maxDRow - minDRow + 1
    const cellPx = pose.size / Math.max(boxCols, boxRows)
    const startX = pose.x + (pose.size - boxCols * cellPx) / 2
    const startY = pose.y + (pose.size - boxRows * cellPx) / 2

    for (let i = 0; i < piece.cells.length; i++) {
      const preview = piece.cells[i]
      const cell = cells[i]
      if (cell === undefined) continue
      const x = startX + (cell.dCol - minDCol) * cellPx
      const y = startY + (cell.dRow - minDRow) * cellPx
      preview.sprite.x = x
      preview.sprite.y = y
      preview.sprite.width = cellPx
      preview.sprite.height = cellPx
      preview.sprite.alpha = pose.alpha
      preview.fallback.x = x
      preview.fallback.y = y
      preview.fallback.alpha = pose.alpha
      if (
        !preview.useTexture &&
        preview.value !== null &&
        preview.fallbackDrawnSize !== cellPx
      ) {
        // フォールバック図形はサイズ込みで描くため、サイズが変わったら
        // 描き直す (アニメーション中は毎フレーム変わりうるが 1 矩形のみ)。
        preview.fallback.clear()
        preview.fallback
          .roundRect(0, 0, cellPx, cellPx, 8)
          .fill({ color: BLOCK_COLORS[preview.value] })
        preview.fallbackDrawnSize = cellPx
      }
      preview.text.x = x + cellPx / 2
      preview.text.y = y + cellPx / 2
      preview.text.alpha = pose.alpha
      const scale = cellPx / piece.baseSize
      preview.text.scale.set(scale)
    }
  }
}

/** ピースの同値判定用署名 (Issue #110)。 */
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
