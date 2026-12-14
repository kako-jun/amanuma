/**
 * ボード描画専用クラス (Issue #15)。
 *
 * 旧 Phaser 版で `add.graphics()` を毎フレーム `clear()` → 再描画する
 * シンプルな方針を採っていたため、PixiJS 移行後もそれを踏襲する。
 * `PIXI.Graphics` は v8 で内部的に再生成コストが下がっており、
 * 「毎フレーム clear() して再構築する」前提でも 5x10 程度の盤面なら
 * 十分軽量。
 *
 * 数字テキストは `Text` の再生成コストが (Graphics に比べて) 重いため、
 * `textPool` に保持して使い回す (毎フレームの new を避ける)。
 *
 * v2 ビジュアル: 盤面の背景・枠線は写実プレート (BeakerPlate) が担うため
 * ここでは描かない。本クラスは「単純な図形のブロック」を、p5.js 的な
 * なめらかな動きでプレートの上に乗せることに専念する:
 * - 論理位置 → 描画位置をバネ (spring) で補間する。ブロックは硬い
 *   ガラスなので、着地時のスクアッシュ (縦つぶれ変形) は付けない
 *   (Issue #106)。沈み込みは位置バネの追随だけで表現する
 * - 重力で 1 セルずつ沈む積みセル (Issue #143 の settle / Issue #107 の
 *   連鎖重力) は、補間状態 (描画位置・速度) を新しい論理位置へ引き継ぎ、
 *   バネをステップ跨ぎで連続させる (Issue #164、
 *   `src/game/gravityVisualTransfer.ts`)。引き継ぎが無いと 1 セル動く
 *   たびに visual が作り直され、描画が跳んでガクガクする
 * - 落下中ブロックは水の中を sin でゆらゆら揺れ、薄い残像を引く
 * - 消去されたブロックは即座に消さず、ゴーストが浮き上がりながら
 *   溶けるようにフェードする (BoardEffects の上昇泡と重なる)。
 *   ゴーストはフレーム差分では検知しない: 重力で下へ動いたブロックの
 *   旧位置も「消えた」ように見えるため、差分方式だと生きているブロックが
 *   二重表示になる。生成は ChainRunner の消去通知 (onClear) を受けた
 *   {@link BoardRenderer.notifyCleared} だけが行う (Issue #64 must#1)
 *
 * これは全て描画レイヤーの補間であり、GameState の論理位置・物理・
 * ルールには一切触れない。状態の更新は外部 (GameScene 経由) が行い、
 * 本クラスは `setState()` で再ターゲットされるか、`update()` で
 * 同じ参照を再描画する。
 */

import { Container, Graphics, Sprite, Text } from 'pixi.js'
import type {
  BlockValue,
  FallingBlock,
  GameState,
  PieceCell,
} from '../types/GameState'
import {
  detectRotationQuarterTurns,
  rotateOffsetByDeg,
  rotationVisualAngleDeg,
} from '../game/rotationAnimation'
import {
  decodeOverflowPositionKey,
  isGarbageBoardCell,
  isOverflowPositionKey,
  overflowCellsOf,
  overflowPositionKey,
} from '../game/board'
import {
  matchGravityVisualTransfers,
  type GravityCellRef,
} from '../game/gravityVisualTransfer'
import { fallingCells } from '../game/piece'
import {
  getGarbageGlassBlockTexture,
  getGlassBlockTexture,
  GLASS_TEXTURE_LOGICAL_SIZE,
} from './effects/glassBlock'
import {
  getBubbleTextures,
  getCrackTextures,
  getGlowTextures,
  pickEffectTexture,
} from '../assets/effects'
import {
  BLOCK_COLORS,
  BOARD_BORDER_WIDTH,
  CELL_SIZE,
  GARBAGE_BLOCK_COLOR,
  UI_TEXT_PRIMARY,
} from '../constants/colors'

export interface BoardRendererOptions {
  /** 1 セルのピクセルサイズ */
  cellSize: number
  /** ボード枠線の太さ (互換のため保持。v2 では枠線はプレート側が担う) */
  borderWidth: number
  /**
   * スナップ表示 (Issue #199、棋譜リプレイ専用)。
   *
   * true のとき、バネ補間・漂い・落下ブロックの横揺れを一切使わず、
   * 全セルを論理位置そのものへ即座に描く。リプレイは独立した
   * スナップショット列を 1 手ずつ差し替えるため、通常の補間では
   * 差し替えのたびに全セルの補間状態が作り直され (生成位置は目標の
   * 14px 上)、盤面全体が跳ねて見える。スナップ表示ではステップ
   * 切り替えで描画位置が 1px も動かない。ライブのゲーム経路
   * (PlayerBoard の通常生成) では指定しない (従来通り false)。
   */
  snap?: boolean
}

const DEFAULT_OPTIONS: BoardRendererOptions = {
  cellSize: CELL_SIZE,
  borderWidth: BOARD_BORDER_WIDTH,
}

/**
 * 着水時セル横揺れ (Issue #17)。
 *
 * `shake(row, col)` で記録されたセルは、`SHAKE_DURATION_MS` の間だけ
 * `sin(t * ω) * decay` の x オフセットを乗せて揺れる。GameState を汚さず、
 * 描画レイヤーだけで完結させる。
 */
interface ShakeEntry {
  row: number
  col: number
  startMs: number
}

const SHAKE_DURATION_MS = 600
const SHAKE_AMPLITUDE_PX = 3
const SHAKE_FREQ_HZ = 12 // 12Hz ≈ 0.6 秒で 7 周期、減衰と相まって「揺れて止まる」

// ----------------------------------------------------------------------
// p5 的モーション (v2): バネ補間・揺れ・残像・消去ゴースト
// ----------------------------------------------------------------------

/** 位置バネの硬さ [1/s^2]。大きいほどキビキビ、小さいほど水中らしく緩い。 */
const SPRING_K = 210
/** 位置バネの減衰比。1 未満でわずかに行き過ぎてから沈み込む。 */
const SPRING_DAMPING = 0.82
/** 落下中ブロックの横揺れ振幅 [px] と角速度 [rad/ms]。 */
const FALLING_SWAY_PX = 2.4
const FALLING_SWAY_SPEED = 0.0018
/** 積みブロックの微かな漂い [px]。水流でごく僅かに揺れる。 */
const SETTLED_DRIFT_PX = 0.7
/**
 * 消去ゴーストの寿命 [ms]。
 *
 * v3 追加要件 (kako): 消去は「ブロックが泡になる」相変化として読めること。
 * ゴーストは 3 段階で描く (詳細は drawGhost):
 *   1. 崩壊 (0〜38%): ヒビが入り、破片がはらりと落ちて形が崩れる
 *   2. 気化 (30〜68%): ブロック色の光を放ちながらガスへ変わる
 *   3. 泡化 (55〜100%): ガスが泡に凝集し、水面へ上昇する
 * 全体 1500ms は演出上の長さで、論理側の消去・連鎖は即時に進むため
 * ゲーム進行は止まらない。
 */
const GHOST_DURATION_MS = 1500
/** 決定的な疑似乱数 (ゴーストごとの破片・泡の散らばりを安定させる)。 */
function ghostRand(seed: number): number {
  const v = Math.sin(seed * 127.1 + 311.7) * 43758.5453
  return v - Math.floor(v)
}

/** ヒビマスクの角丸矩形 (盤面座標, px)。 */
export interface CrackMaskRect {
  x: number
  y: number
  width: number
  height: number
  radius: number
}

/**
 * ヒビをブロックの輪郭内に閉じ込めるマスク矩形を返す純粋関数 (Issue #98)。
 *
 * 幾何は `drawBlockShape` のベクター経路と同一: 中心 (cx, cy)・一辺
 * sizePx の正方形から pad = 0.75 × (sizePx / cellSize) を内側へ取り、
 * 角半径は 8 × (sizePx / cellSize)。ガラス経路のテクスチャも実測で
 * 同一である: `glassBlock.ts` はテクスチャ (論理 48px = 1 セル) の
 * pad 0.75px・本体 46.5px・角半径 8px で本体を描くため、sizePx で
 * 描いたときの可視ガラスの内側余白は 0.75 × (sizePx / 48) となり
 * ベクター経路と一致する (テクスチャ内の落影は本体の外へ滲むが、
 * それは影であってガラス面ではないためマスクには含めない)。
 * よって両経路ともこの矩形が「見えているガラス」の輪郭そのものになる。
 *
 * ただしこの一致が成り立つのは `cellSize === CELL_SIZE (48)` のときに
 * 限る: ガラス経路の inset はテクスチャの論理サイズ 48 を基準に決まり、
 * ベクター経路の inset は `sizePx / cellSize` を基準に決まるため、
 * cellSize が 48 以外だと両者の比率がずれる。本番では PlayerBoard が
 * 常に `cellSize: CELL_SIZE` でレンダラを構築する (PlayerBoard.ts) ため
 * この前提は満たされる。
 */
export function crackMaskRect(
  cx: number,
  cy: number,
  sizePx: number,
  cellSize: number
): CrackMaskRect {
  const ratio = sizePx / cellSize
  const pad = 0.75 * ratio
  const inner = sizePx - pad * 2
  return {
    x: cx - sizePx / 2 + pad,
    y: cy - sizePx / 2 + pad,
    width: inner,
    height: inner,
    radius: 8 * ratio,
  }
}
/** 落下残像: 何フレーム前を引くか (60fps 想定で約 70ms / 140ms 前)。 */
const TRAIL_OFFSETS = [4, 8]
const TRAIL_ALPHAS = [0.1, 0.05]

/** 積みブロック 1 個の描画補間状態。論理セル (row, col) に紐づく。 */
interface CellVisual {
  /** 描画位置 (セル左上, px)。バネで論理位置へ追随する。 */
  x: number
  y: number
  vx: number
  vy: number
  /** 漂いの位相 (セルごとにずらす)。 */
  phase: number
}

/** 落下中ブロックの描画補間状態。 */
interface FallingVisual {
  x: number
  y: number
  vx: number
  vy: number
  /** 現在の追随目標 (アンカーセルの論理位置, px)。着地引き継ぎで
   * 各セルの目標との差分を求めるために保持する (Issue #110)。 */
  targetX: number
  targetY: number
  /**
   * 現在追随中の列のミラー (毎フレーム owner.col から同期)。
   * 着地引き継ぎの列判定には使わない (陳腐化しうるため、判定は
   * spawnCellVisual が owner.col を直接見る)。
   * 本番コードからは読み取られず、落下補間の追随をテスト (E7/E8) が
   * 観測・assert するためのミラーとして残す。
   */
  col: number
  /**
   * 前回 draw 時点のセル集合 (Issue #141)。論理回転の検知に使う。
   * 回転はセル集合の変化として現れるため、描画側は入力イベントを
   * 知らなくても「いつ・どちら向きに回ったか」を復元できる。
   */
  prevCells: readonly PieceCell[]
  /**
   * 回転アニメーションの開始相対角 [deg] と開始時刻 (Issue #141)。
   * 相対角は論理セル配置に対する見かけのずれで、回転直後は ∓90°
   * (旧向き) から 0° (論理向き) へ補間される。連続回転時は現在の
   * 相対角を引き継いで再始動するため、見かけの角度は跳ばない。
   */
  rotFromDeg: number
  rotStartMs: number
  phase: number
  /** 残像用: 直近フレームの描画中心履歴 (新しい順ではない、時系列順)。 */
  history: { x: number; y: number }[]
  lastSeenMs: number
  /**
   * この補間状態が追随する fallingBlock 本人 (Issue #68)。
   * スポーンのたびに fallingBlock は新しいオブジェクトになるため、
   * オブジェクト同一性で「同じブロックか」を判定する。列だけでは判定しない
   * (旧実装は列一致だけで前ブロックの補間状態を引き継ぎ、着地位置から
   * スポーン位置へバネで跳ね戻るポップバックの原因になっていた)。
   */
  owner: FallingBlock
}

/** 消去されたブロックの残像。浮き上がりながら溶ける。 */
interface Ghost {
  cx: number
  cy: number
  value: BlockValue
  /** お邪魔由来か (Issue #159)。true ならゴーストも灰色で溶ける。 */
  garbage?: boolean
  startMs: number
  phase: number
}

/** バネを 1 ステップ進める (半陰的オイラー)。戻り値は新しい [位置, 速度]。 */
function springStep(
  pos: number,
  vel: number,
  target: number,
  k: number,
  dampingRatio: number,
  dt: number
): [number, number] {
  const c = 2 * Math.sqrt(k) * dampingRatio
  const nextVel = vel + ((target - pos) * k - vel * c) * dt
  return [pos + nextVel * dt, nextVel]
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3)
}

export class BoardRenderer extends Container {
  /** 矩形・枠線などのプリミティブ描画用 (毎フレーム clear → 再構築)。 */
  private readonly graphics: Graphics
  /** ブロック上の数字テキスト用プール (使い回し)。ガラススプライトが
   * 使えない環境でのフォールバック描画専用 (v3)。 */
  private readonly textPool: Text[]
  /** ガラスブロック表示用スプライトプール (v3)。毎フレーム先頭から
   * 順に割り当てるため、プールの生成順 = 描画順 (奥→手前) になる。 */
  private readonly spritePool: Sprite[] = []
  /** 今フレームに割り当て済みのスプライト数。 */
  private spriteCursor = 0
  /** ガラススプライト描画が使えるか (draw ごとに判定)。 */
  private useGlass = false
  /** 消去ゴーストの相変化エフェクト (ヒビ・破片・ガスの光・泡) 専用。
   * スプライトより手前に描く必要があるため、draw の末尾で最前面へ
   * 並べ替える。 */
  private readonly fxGraphics: Graphics
  /** ゴーストのアートワークスプライト (ヒビ/発光/泡、Issue #82) 専用レイヤー。
   * fxGraphics (破片・微粒子) より手前に描くため、draw の末尾で
   * fxGraphics の直後へ並べ替える。 */
  private readonly fxSpriteLayer: Container
  /** fx スプライトプール (使い回し)。毎フレーム先頭から割り当てる。 */
  private readonly fxSpritePool: Sprite[] = []
  /** 今フレームに割り当て済みの fx スプライト数。 */
  private fxSpriteCursor = 0
  /** ヒビ専用マスクのプール (Issue #98)。fx スプライトプールと同じ流儀で
   * 毎フレーム先頭から割り当て、ヒビ以外の用途では使わない。マスクは
   * fxSpriteLayer の子として保持し (マスクは被マスク対象と同じ階層に
   * 置くのが PixiJS の流儀で、本リポの BeakerPlate 等も同じ)、
   * destroy() で明示的に破棄する。 */
  private readonly crackMaskPool: Graphics[] = []
  /** 今フレームに割り当て済みのヒビマスク数。 */
  private crackMaskCursor = 0
  private readonly options: BoardRendererOptions
  private state: GameState | null = null
  /** 着水セル横揺れの登録テーブル (Issue #17)。`update()` 内で時刻フィルタする。 */
  private shakes: ShakeEntry[] = []
  /** 積みブロックの描画補間状態 (key = row * cols + col)。 */
  private visuals = new Map<number, CellVisual>()
  /**
   * 前回 draw 時点の、列ごとの積みセル並び (はみ出し含む、row 昇順)
   * のスナップショット (Issue #164)。重力で下へ動いたセルの補間状態を
   * 新しい論理位置へ引き継ぐための対応付けに使う。setState で破棄する
   * (別盤面の対応付けを持ち込まない)。
   */
  private prevSettledColumns: Map<number, GravityCellRef[]> | null = null
  /**
   * 保留お邪魔の値の並び (Issue #83)。描画専用コピーで、PlayerBoard が
   * `setPendingGarbage` で同期する。本コピー自体は判定には使わない
   * (回転検証が読むモデル側の参照元は `GameState.pendingGarbage` で、
   * PlayerBoard が同じ並びをそちらへも同期する、Issue #145)。
   */
  private pendingGarbage: BlockValue[] = []
  private fallingVisual: FallingVisual | null = null
  /**
   * fallingBlock 描画の抑止 (Issue #103)。Next パネルの旧 1 つ目が
   * スポーン位置へ飛行している間だけ PlayerBoard が立て、実物の落下
   * ブロックと飛行中プレビューの二重表示を防ぐ。補間状態の追随自体は
   * 抑止中も続ける (スポーン位置で生成され、目標へバネ追随する) ため、
   * 抑止を解いた瞬間にブロックはその時点の描画位置に現れる。引き継ぎの
   * 到達点は最後に完了した draw 時点の描画位置を追うため、残差は
   * 最終フレーム (群) の移動量以下に収まる (ゼロとは限らない)。
   * 抑止されるのは残像・本体の描画だけ。
   */
  private fallingSuppressed = false
  /**
   * 直近の draw で落下中ブロックを描いた左上座標 (盤面ローカル px、
   * Issue #103 レビュー S-1)。本体描画に使う `fv.x + sway, fv.y`
   * そのものを記録する。描画抑止中は本体こそ描かないが、補間追随と
   * sway の算出は行うため、その場合は「描くはずだった」左上座標を
   * 記録する (飛行の到達点はこの座標 — 最後に完了した draw 時点の
   * 描画位置 — を追うため、抑止解除時の引き継ぎにバネの遅れ・
   * 横揺れぶんのジャンプは出ない。ただし完了フレームで新たに
   * ステップした描画位置との間には、最終フレーム (群) の移動量
   * ぶん以下の残差が残りうる)。
   * 落下中ブロックが無い draw では null に戻す。
   */
  private lastFallingDrawnPosition: { x: number; y: number } | null = null
  /** 直近の draw で落下中ピースに適用した回転相対角 [deg] (Issue #141)。 */
  private lastFallingRotAngleDeg = 0
  private ghosts: Ghost[] = []
  /** 前回 draw の時刻 [ms]。dt 算出用 (0 = 未初期化)。 */
  private lastDrawMs = 0
  /**
   * 時刻ソース。テストで差し替え可能。
   * 既定は `performance.now`。SSR / Node 環境などでも fallback 可能なように
   * 関数として保持する。
   */
  private readonly now: () => number

  constructor(
    state: GameState,
    opts?: Partial<BoardRendererOptions>,
    now: () => number = () => performance.now()
  ) {
    super()
    this.options = { ...DEFAULT_OPTIONS, ...opts }
    this.graphics = new Graphics()
    this.addChild(this.graphics)
    this.fxGraphics = new Graphics()
    this.addChild(this.fxGraphics)
    this.fxSpriteLayer = new Container()
    this.addChild(this.fxSpriteLayer)
    this.textPool = []
    this.now = now
    this.setState(state)
  }

  /** 別の state に切り替える (再ターゲット)。プール容量も合わせて拡張する。 */
  setState(state: GameState): void {
    this.state = state
    // 補間状態は state ごとに作り直す (別盤面の残像を持ち込まない)。
    this.visuals = new Map()
    this.prevSettledColumns = null
    this.fallingVisual = null
    this.lastFallingDrawnPosition = null
    this.lastFallingRotAngleDeg = 0
    this.ghosts = []
    this.lastDrawMs = 0
    // テキストプールは実際に描く数 (占有盤面セル + はみ出し + 落下
    // ピースのセル + 保留お邪魔) ちょうどまで拡張する (PR #127
    // レビュー)。盤面寸法からの概算式では、手作り state の多量の
    // はみ出しで不足し drawBlock がプール外を引いて例外になりうる。
    this.ensureTextPool(this.requiredTextCount(state))
    this.draw()
  }

  /**
   * 毎フレーム呼ばれる。state は外部から更新される前提。
   * state を持っていなければ no-op。
   */
  update(): void {
    if (!this.state) return
    this.draw()
  }

  /**
   * 指定セルを「着水的に」揺らす (Issue #17)。
   *
   * 約 0.6 秒で減衰する横揺れを描画レイヤーで重ねる。
   * GameState は触らず、`BoardRenderer` 内の `shakes` 配列に時刻を
   * 記録するのみ。同じ (row, col) を多重登録しても重ね合わせ動作になる
   * (短時間に複数着水が起きるケースは現状想定していないため許容)。
   */
  shake(row: number, col: number): void {
    this.shakes.push({ row, col, startMs: this.now() })
  }

  /**
   * 保留お邪魔の表示データを同期する (Issue #83)。
   *
   * 並びは受け取り順。水面のすぐ上 (row -1 相当) に左から並べ、盤面の
   * 列数を超えた分はさらに 1 段上へ折り返す。落下中ブロックより先に
   * 描くため、保留表示が落下ブロックに重なっても落下側が上に見える。
   */
  setPendingGarbage(values: readonly BlockValue[]): void {
    this.pendingGarbage = [...values]
    if (this.state) {
      // 保留分を含めた実際の描画数までテキストプールを確保する。
      this.ensureTextPool(this.requiredTextCount(this.state))
    }
  }

  /**
   * このフレームに数字テキストが必要な数 (PR #127 レビュー)。
   *
   * drawBlock の呼び出し回数そのもの: 占有盤面セル + 保留お邪魔 +
   * はみ出しセル + 落下ピースの全セル。プールはこの数ちょうどまで
   * 拡張すれば不足しない (ゴースト・残像は drawBlockShape で
   * テキストを使わない)。
   */
  private requiredTextCount(state: GameState): number {
    let count = this.pendingGarbage.length + overflowCellsOf(state).length
    for (const row of state.board) {
      for (const cell of row) {
        if (cell !== null) count++
      }
    }
    if (state.fallingBlock !== null) {
      count += fallingCells(state.fallingBlock).length
    }
    return count
  }

  /**
   * fallingBlock の描画抑止を切り替える (Issue #103)。
   * Next パネルからの飛行アニメーションの引き継ぎ専用で、論理状態には
   * 一切触れない。
   */
  setFallingBlockSuppressed(suppressed: boolean): void {
    this.fallingSuppressed = suppressed
  }

  /**
   * 現在の落下中ブロックを直近の draw で描いた左上座標 (盤面ローカル
   * px、Issue #103 レビュー S-1)。論理位置ではなく、バネ追随後の位置に
   * sin 横揺れを重ねた「実際に描かれる位置」を返すため、高速落下で
   * バネが論理位置から遅れていても描画と一致する。Next パネルの飛行
   * 到達点の導出に使う。
   *
   * 次のいずれかでは null を返す (呼び出し側は論理位置へフォール
   * バックすること。生成直後の補間状態は論理位置そのものから始まる
   * ため、フォールバックしても連続性は保たれる):
   * - 落下中ブロックが無い、またはまだ一度も draw されていない
   * - 補間状態が現在の fallingBlock 本人のものではない (スポーン直後で
   *   次の draw がまだ済んでおらず、前ブロックの座標が残っている場合)
   */
  get fallingBlockDrawnPosition(): { x: number; y: number } | null {
    const fv = this.fallingVisual
    const falling = this.state?.fallingBlock ?? null
    if (!fv || falling === null || fv.owner !== falling) return null
    if (this.lastFallingDrawnPosition === null) return null
    return { ...this.lastFallingDrawnPosition }
  }

  /** テスト用: 現在表示中の保留お邪魔。 */
  get pendingGarbageValues(): readonly BlockValue[] {
    return this.pendingGarbage
  }

  /**
   * テスト用: 直近の draw で落下中ピースに適用した回転相対角 [deg]
   * (Issue #141)。落下中ピースが無い / 回転アニメーションが収束して
   * いれば 0。
   */
  get fallingRotationAngleDeg(): number {
    return this.lastFallingRotAngleDeg
  }

  /** テスト用: 現在生存中の shake 数。 */
  get activeShakeCount(): number {
    return this.shakes.length
  }

  /** テスト用: 現在生存中の消去ゴースト数。 */
  get activeGhostCount(): number {
    return this.ghosts.length
  }

  /**
   * 消去されたセルを通知し、その位置に相変化ゴーストを生成する
   * (Issue #64 must#1)。
   *
   * 呼び出し契約: ChainRunner の `onClear` (clearCells の直前) から
   * PlayerBoard 経由で呼ばれること。その時点では対象セルにまだ
   * ブロックが残っているため、値と描画位置をここで確定できる。
   * 既に空のセル (契約外のタイミング) は値が辿れないため無視する。
   *
   * フレーム差分で消去を推測しないのは、重力で移動したブロックの
   * 旧位置までゴースト化して二重表示になるのを防ぐため。重力移動は
   * 本メソッドを通らないので、生きているブロックには決して出ない。
   */
  notifyCleared(positions: Set<number>): void {
    const state = this.state
    if (!state) return
    const { cellSize } = this.options
    const nowMs = this.now()
    for (const key of positions) {
      // はみ出しセル (Issue #71 / #110) は盤面外キーで通知される。
      // 対象セルの値・描画位置は overflowCells から確定する。
      if (isOverflowPositionKey(key)) {
        const { col, row } = decodeOverflowPositionKey(key)
        const overflow = overflowCellsOf(state).find(
          o => o.col === col && o.row === row
        )
        if (overflow === undefined) continue
        const visual = this.visuals.get(key)
        this.ghosts.push({
          cx: visual
            ? visual.x + cellSize / 2
            : overflow.col * cellSize + cellSize / 2,
          cy: visual
            ? visual.y + cellSize / 2
            : overflow.row * cellSize + cellSize / 2,
          value: overflow.value,
          garbage: overflow.garbage === true,
          startMs: nowMs,
          phase: key * 1.37,
        })
        this.visuals.delete(key)
        continue
      }
      const r = Math.floor(key / state.cols)
      const c = key % state.cols
      if (r < 0 || r >= state.rows || c < 0 || c >= state.cols) continue
      const value = state.board[r][c]
      if (value === null) continue
      const visual = this.visuals.get(key)
      this.ghosts.push({
        cx: visual ? visual.x + cellSize / 2 : c * cellSize + cellSize / 2,
        cy: visual ? visual.y + cellSize / 2 : r * cellSize + cellSize / 2,
        value,
        garbage: isGarbageBoardCell(state, r, c),
        startMs: nowMs,
        phase: key * 1.37,
      })
      // 消えたセルの補間状態は破棄する (着地先で新規に生成される)。
      this.visuals.delete(key)
    }
  }

  // ----------------------------------------------------------------------
  // private
  // ----------------------------------------------------------------------

  private draw(): void {
    const state = this.state
    if (!state) return

    // setState を経ずに state が書き換えられた場合 (手作り state の
    // はみ出し追加など) でもプール不足で例外にしないよう、描画の
    // たびに実際の必要数まで拡張する (PR #127 レビュー)。
    this.ensureTextPool(this.requiredTextCount(state))

    const { cellSize } = this.options
    const nowMs = this.now()
    const dtSec =
      this.lastDrawMs === 0
        ? 0
        : Math.min(Math.max((nowMs - this.lastDrawMs) / 1000, 0), 0.05)
    this.lastDrawMs = nowMs

    const g = this.graphics
    g.clear()
    this.fxGraphics.clear()
    // v3: ガラススプライトが使える環境ではスプライト描画に切り替える。
    this.useGlass = getGlassBlockTexture(1) !== null
    this.spriteCursor = 0

    // 着水セル横揺れの時刻フィルタ (Issue #17)。
    this.shakes = this.shakes.filter(s => nowMs - s.startMs < SHAKE_DURATION_MS)

    // 重力で下へ動いた積みセルの補間状態を引き継ぐ (Issue #164)。
    // 掃除より先に行い、動いたセルの visual が「消えたセル」と誤って
    // 落ちないようにする。
    this.transferSettledVisuals(state)

    // 補間状態の掃除: 今フレームにブロックが無いセルの visual は破棄する。
    // これはゴースト生成ではない (must#1)。消去ゴーストは notifyCleared
    // だけが作る。重力で下へ動いたブロックの visual は上の
    // transferSettledVisuals で新位置へ移し替え済みなので、ここで落ちる
    // のは本当に消えたセル (手構築の差し替え等) の分だけになる。
    for (const key of this.visuals.keys()) {
      // はみ出しセルの visual は盤面セルではないため個別に掃除する。
      if (isOverflowPositionKey(key)) {
        const { col, row } = decodeOverflowPositionKey(key)
        const exists = overflowCellsOf(state).some(
          o => o.col === col && o.row === row
        )
        if (!exists) this.visuals.delete(key)
        continue
      }
      const r = Math.floor(key / state.cols)
      const c = key % state.cols
      if (state.board[r][c] === null) this.visuals.delete(key)
    }

    // ゴースト描画 (相変化: 崩壊 → 気化 → 泡化。drawGhost 参照)。
    this.fxSpriteCursor = 0
    this.crackMaskCursor = 0
    this.ghosts = this.ghosts.filter(
      gh => nowMs - gh.startMs < GHOST_DURATION_MS
    )
    for (const gh of this.ghosts) {
      this.drawGhost(gh, nowMs)
    }
    // 今フレーム使わなかった fx スプライトは隠す。ヒビマスクが残った
    // まま再利用されると発光・泡まで切り抜いてしまうため、マスクも
    // ここで外す (Issue #98、プールの衛生)。
    for (let i = this.fxSpriteCursor; i < this.fxSpritePool.length; i++) {
      this.fxSpritePool[i].visible = false
      this.fxSpritePool[i].mask = null
    }
    // 今フレーム使わなかったヒビマスクは隠す (次フレームの割り当て時に
    // nextCrackMask が形状を作り直す)。
    for (let i = this.crackMaskCursor; i < this.crackMaskPool.length; i++) {
      this.crackMaskPool[i].visible = false
    }

    // 描画したテキストインデックス。残りは visible=false で隠す。
    let textIndex = 0

    // 盤面のブロック描画 (バネ補間)。
    for (let r = 0; r < state.rows; r++) {
      for (let c = 0; c < state.cols; c++) {
        const cell = state.board[r][c]
        if (cell === null) continue
        const key = r * state.cols + c
        const targetX = c * cellSize + this.computeShakeOffset(r, c, nowMs)
        const targetY = r * cellSize
        let visual = this.visuals.get(key)
        if (!visual) {
          visual = this.spawnCellVisual(c, targetX, targetY)
          this.visuals.set(key, visual)
        }
        if (this.options.snap) {
          // スナップ表示 (Issue #199): 補間状態の生成位置に依らず
          // 論理位置そのものへ固定する。
          visual.x = targetX
          visual.y = targetY
          visual.vx = 0
          visual.vy = 0
        } else if (dtSec > 0) {
          ;[visual.x, visual.vx] = springStep(
            visual.x,
            visual.vx,
            targetX,
            SPRING_K,
            SPRING_DAMPING,
            dtSec
          )
          ;[visual.y, visual.vy] = springStep(
            visual.y,
            visual.vy,
            targetY,
            SPRING_K,
            SPRING_DAMPING,
            dtSec
          )
        }
        const drift = this.options.snap
          ? 0
          : Math.sin(nowMs * 0.0011 + visual.phase) * SETTLED_DRIFT_PX
        // お邪魔由来セルは値によらず灰色で描く (Issue #159)。
        this.drawBlock(
          visual.x + drift,
          visual.y,
          cell,
          textIndex,
          isGarbageBoardCell(state, r, c)
        )
        textIndex++
      }
    }

    // 保留お邪魔 (Issue #83): 水面のすぐ上 (row -1) に受け取り順で左から
    // 並べ、列数を超えた分は 1 段ずつ上へ折り返す。盤面セルではないため
    // バネ補間・漂いの対象にせず、そのままの位置に描く。はみ出しブロック
    // と落下中ブロックより先に描くことで、重なった場合はそちらが上に
    // 見える (= 保留表示がはみ出しの値・存在や落下ブロックの視認・操作を
    // 妨げない)。
    for (let i = 0; i < this.pendingGarbage.length; i++) {
      const col = i % state.cols
      const row = -1 - Math.floor(i / state.cols)
      // 保留お邪魔は全てお邪魔由来なので値によらず灰色で描く (Issue #159)。
      this.drawBlock(
        col * cellSize,
        row * cellSize,
        this.pendingGarbage[i],
        textIndex,
        true
      )
      textIndex++
    }

    // はみ出しセル (Issue #71 / #110): 満杯列の上 (row <= -1 = 水面より上)
    // に乗ったセルを、積みブロックと同じバネ補間で描く。水面ラインより上に
    // 見えること自体が「ここから上がアウト」の視覚キューになる。保留お邪魔
    // も同じ row -1 帯に描かれるため、保留より後 (手前) に描いて、同列に
    // 保留の先頭段があってもはみ出しの値・存在が隠れないようにする。
    for (const overflow of overflowCellsOf(state)) {
      const key = overflowPositionKey(overflow.col, overflow.row)
      const targetX =
        overflow.col * cellSize +
        this.computeShakeOffset(overflow.row, overflow.col, nowMs)
      const targetY = overflow.row * cellSize
      let visual = this.visuals.get(key)
      if (!visual) {
        visual = this.spawnCellVisual(overflow.col, targetX, targetY)
        this.visuals.set(key, visual)
      }
      if (this.options.snap) {
        visual.x = targetX
        visual.y = targetY
        visual.vx = 0
        visual.vy = 0
      } else if (dtSec > 0) {
        ;[visual.x, visual.vx] = springStep(
          visual.x,
          visual.vx,
          targetX,
          SPRING_K,
          SPRING_DAMPING,
          dtSec
        )
        ;[visual.y, visual.vy] = springStep(
          visual.y,
          visual.vy,
          targetY,
          SPRING_K,
          SPRING_DAMPING,
          dtSec
        )
      }
      const drift = this.options.snap
        ? 0
        : Math.sin(nowMs * 0.0011 + visual.phase) * SETTLED_DRIFT_PX
      this.drawBlock(
        visual.x + drift,
        visual.y,
        overflow.value,
        textIndex,
        overflow.garbage === true
      )
      textIndex++
    }

    // 落下中ブロック (浮動小数 row をそのまま使う)。
    const falling = state.fallingBlock
    if (falling) {
      const targetX = falling.col * cellSize
      const targetY = falling.row * cellSize
      let fv = this.fallingVisual
      // 別ブロック (スポーン直後) なら補間状態は作り直す (Issue #68)。
      // 前ブロックの位置・速度・残像履歴を引き継ぐと、次ブロックが着地位置
      // からスポーン位置へ跳ね戻って見える (ポップバック)。
      if (!fv || fv.owner !== falling) {
        fv = {
          x: targetX,
          y: targetY,
          vx: 0,
          vy: 0,
          targetX,
          targetY,
          col: falling.col,
          prevCells: fallingCells(falling),
          rotFromDeg: 0,
          rotStartMs: nowMs,
          phase: nowMs * 0.001,
          history: [],
          lastSeenMs: nowMs,
          owner: falling,
        }
        this.fallingVisual = fv
      }
      fv.targetX = targetX
      fv.targetY = targetY
      // tryMove は同一オブジェクトの col をインプレースで変える。
      // 着地引き継ぎの列判定 (spawnCellVisual) はこのキャッシュではなく
      // fv.owner.col を直接見るため、同期のタイミングには依存しない。
      // fv.col は「現在追随中の列」のミラーとして毎フレーム同期しておく。
      fv.col = falling.col
      if (this.options.snap) {
        // スナップ表示 (Issue #199): 落下ブロックも論理位置へ固定する。
        fv.x = targetX
        fv.y = targetY
        fv.vx = 0
        fv.vy = 0
      } else if (dtSec > 0) {
        ;[fv.x, fv.vx] = springStep(
          fv.x,
          fv.vx,
          targetX,
          SPRING_K * 1.6,
          0.9,
          dtSec
        )
        ;[fv.y, fv.vy] = springStep(
          fv.y,
          fv.vy,
          targetY,
          SPRING_K * 1.6,
          0.9,
          dtSec
        )
      }
      fv.lastSeenMs = nowMs
      const sway = this.options.snap
        ? 0
        : Math.sin(nowMs * FALLING_SWAY_SPEED + fv.phase * 7) * FALLING_SWAY_PX
      // 本体描画 (および抑止中に描くはずだった位置) の左上を記録する
      // (Issue #103 レビュー S-1)。下の drawBlock 呼び出しと必ず同じ
      // 値を使うこと。
      this.lastFallingDrawnPosition = { x: fv.x + sway, y: fv.y }
      const cx = fv.x + sway + cellSize / 2
      const cy = fv.y + cellSize / 2
      fv.history.push({ x: cx, y: cy })
      if (fv.history.length > 12) fv.history.shift()
      // ピースの全セルを描く (Issue #110)。アンカーの補間位置 + セル
      // オフセットで各セルを配置し、セルごとの値でガラスブロックを描く。
      const cells = fallingCells(falling)
      // 回転アニメーション (Issue #141): セル集合の変化から論理回転を
      // 検知し、見かけのセル配置を旧向きから新しい論理向きへ
      // ROTATION_ANIMATION_MS かけて補間する。論理回転は入力の瞬間に
      // 適用済みで、ここは描画専用 (衝突判定は一切しない)。
      // - 連続回転: 現在の見かけ相対角を引き継ぎ、そこへ新しい回転ぶん
      //   (-90° × 回転数。描画間に 2 回転入れば -180°) を加えた角度から
      //   補間を再始動する (角度は跳ばない)。
      // - 横移動: 論理位置 (col) は即時適用され、アンカーのバネ追随が
      //   そのまま見た目に反映される。回転補間はセルオフセットだけに
      //   掛かるため、移動と回転のアニメーションは干渉しない。
      // - 1 セルピースはセル集合が変わらないため検知されず、従来通り
      //   回転して見えない (コードパスは形状によらず一様)。
      const rotationTurns = detectRotationQuarterTurns(fv.prevCells, cells)
      if (rotationTurns !== null) {
        const currentDeg = rotationVisualAngleDeg(
          nowMs - fv.rotStartMs,
          fv.rotFromDeg
        )
        // 描画間に 2 回転入った場合 (180° 変化) も、現在の見かけ角から
        // -90° × 回転数 (=-180°) を始点に補間する (跳ばない)。
        fv.rotFromDeg = currentDeg - 90 * rotationTurns
        fv.rotStartMs = nowMs
      }
      fv.prevCells = cells
      const rotAngleDeg = rotationVisualAngleDeg(
        nowMs - fv.rotStartMs,
        fv.rotFromDeg
      )
      this.lastFallingRotAngleDeg = rotAngleDeg
      // このフレームで使う描画用セルオフセット (回転補間適用後)。
      const cellOffsets = cells.map(cell =>
        rotateOffsetByDeg(cell.dCol, cell.dRow, rotAngleDeg)
      )
      // 描画抑止中 (Issue #103 の飛行引き継ぎ) は残像・本体とも描かない。
      // 補間状態の追随は上で済んでいるため、解除時はその時点の
      // 描画位置にそのまま現れる。
      if (!this.fallingSuppressed) {
        // 残像 (古い順に薄く)。履歴はアンカー中心なので、セル中心は
        // オフセットぶんずらす。
        for (let i = 0; i < TRAIL_OFFSETS.length; i++) {
          const idx = fv.history.length - 1 - TRAIL_OFFSETS[i]
          if (idx < 0) continue
          const h = fv.history[idx]
          for (let ci = 0; ci < cells.length; ci++) {
            this.drawBlockShape(
              h.x + cellOffsets[ci].x * cellSize,
              h.y + cellOffsets[ci].y * cellSize,
              cellSize,
              cells[ci].value,
              TRAIL_ALPHAS[i]
            )
          }
        }
        for (let ci = 0; ci < cells.length; ci++) {
          this.drawBlock(
            fv.x + sway + cellOffsets[ci].x * cellSize,
            fv.y + cellOffsets[ci].y * cellSize,
            cells[ci].value,
            textIndex
          )
          textIndex++
        }
      } else {
        // 抑止中も textIndex はセルごとに進める (スロット予約) が、末尾の
        // 未使用テキスト掃除は textIndex 以降しか隠さないため、予約した
        // スロットはここで明示的に隠す。前フレームの数字が残ると
        // 非ガラス経路で二重表示になる。プールが想定より短い場合でも
        // この分岐は安全な no-op になるようガードする (Issue #103
        // レビュー nit-3)。
        for (let i = 0; i < cells.length; i++) {
          const suppressedText = this.textPool[textIndex]
          if (suppressedText) suppressedText.visible = false
          textIndex++
        }
      }
    } else {
      // 着地したブロックの補間引き継ぎ (spawnCellVisual) は、この draw の
      // 盤面ループ側で既に済んでいる。ここで即座に破棄し、次ブロックの
      // スポーン時に前ブロックの補間状態が残らないようにする (Issue #68)。
      this.fallingVisual = null
      this.lastFallingDrawnPosition = null
      this.lastFallingRotAngleDeg = 0
    }

    // 使わなかったテキストは隠す (ガラス描画時はテキスト自体を使わない)。
    for (let i = this.useGlass ? 0 : textIndex; i < this.textPool.length; i++) {
      this.textPool[i].visible = false
    }
    // 使わなかったスプライトは隠す。
    for (let i = this.spriteCursor; i < this.spritePool.length; i++) {
      this.spritePool[i].visible = false
    }
    // 相変化エフェクト (ヒビ・破片・光・泡) は最前面に描く。
    this.addChild(this.fxGraphics)
    this.addChild(this.fxSpriteLayer)
  }

  /** fx スプライトプールから次の 1 枚を取り出す (必要なら生成する)。 */
  private nextFxSprite(): Sprite {
    let sprite = this.fxSpritePool[this.fxSpriteCursor]
    if (!sprite) {
      sprite = new Sprite()
      sprite.visible = false
      this.fxSpriteLayer.addChild(sprite)
      this.fxSpritePool.push(sprite)
    }
    this.fxSpriteCursor++
    // 前フレームにヒビで使われた個体が発光・泡へ回ってもマスクを
    // 引き継がないよう、貸し出し時に必ず外す (Issue #98)。ヒビ側は
    // 貸し出し後に改めてマスクを付ける。
    sprite.mask = null
    return sprite
  }

  /**
   * ヒビ専用マスクをプールから 1 個取り出し、本体と同じ変換 (中心・
   * サイズ) の角丸矩形に作り直して返す (Issue #98)。マスクの幾何は
   * 純粋関数 crackMaskRect が決める。ゴーストが終われば次フレームの
   * draw() が未使用分を隠し、スプライト側の参照は nextFxSprite の
   * 貸し出しと未使用分の掃除で外れるため、マスクが他の演出へ漏れない。
   */
  private nextCrackMask(cx: number, cy: number, sizePx: number): Graphics {
    let mask = this.crackMaskPool[this.crackMaskCursor]
    if (!mask) {
      mask = new Graphics()
      mask.visible = false
      this.fxSpriteLayer.addChild(mask)
      this.crackMaskPool.push(mask)
    }
    this.crackMaskCursor++
    const rect = crackMaskRect(cx, cy, sizePx, this.options.cellSize)
    mask.clear()
    mask
      .roundRect(rect.x, rect.y, rect.width, rect.height, rect.radius)
      .fill({ color: 0xffffff, alpha: 1 })
    mask.visible = true
    return mask
  }

  /** 破棄時にヒビマスクを確実に始末する (Issue #98)。 */
  override destroy(options?: Parameters<Container['destroy']>[0]): void {
    for (const sprite of this.fxSpritePool) {
      sprite.mask = null
    }
    for (const mask of this.crackMaskPool) {
      mask.destroy()
    }
    this.crackMaskPool.length = 0
    super.destroy(options)
  }

  /**
   * 消去ゴースト 1 個を「ブロックが泡になる」3 段階の相変化で描く。
   *
   * - 崩壊 (p 0〜0.38): 本体が小刻みに震え、ヒビ (写実アートワークの
   *   スプライト、Issue #82) が走り、ガラス片 (小さな多角形) が
   *   外側へはらりと落ちる。本体は少しずつ縮み、α が下がり始める。
   * - 気化 (p 0.30〜0.68): 本体は膨らみながら α が 0 へ溶け、
   *   代わりにブロック色の光 (アートワークスプライト + 白い芯) が
   *   sin カーブで明るくなってから衰える。光る微粒子が雲の中で
   *   ゆっくり漂う。
   * - 泡化 (p 0.55〜1.0): 光の雲の位置から泡 (アートワークスプライト)
   *   が 5 個生まれ、揺れながら水面方向へ上昇し、薄くなって消える。
   *   泡は水面 (y=0) を越えない: 水面へ近づくとフェードし、
   *   上端が水面に達したら描かない (Issue #82、水中専用ルール)。
   *   BoardEffects の上昇泡はこの最終段階と重なり、「泡になった」
   *   着地までを連続して見せる。
   *
   * 破片・微粒子・泡の散らばりは ghostRand(phase) で決定的に決める
   * (フレーム間で飛ばない)。
   */
  private drawGhost(gh: Ghost, nowMs: number): void {
    const { cellSize } = this.options
    const fx = this.fxGraphics
    // お邪魔由来のゴーストは灰色の光で溶ける (Issue #159)。
    const color = gh.garbage ? GARBAGE_BLOCK_COLOR : BLOCK_COLORS[gh.value]
    const p = (nowMs - gh.startMs) / GHOST_DURATION_MS
    const seed = gh.phase * 13.7 + gh.value * 7.3

    // --- 本体の形 (崩壊 → 気化で溶ける) -------------------------------
    // 崩壊中は震えが増し、気化ではわずかに膨らんでから消える。
    const crumble = Math.min(p / 0.38, 1)
    const jitter =
      crumble * crumble * 2.2 * Math.sin(nowMs * 0.09 + gh.phase * 9)
    const gasFade = p < 0.3 ? 0 : Math.min((p - 0.3) / 0.32, 1)
    const bodyAlpha = (1 - crumble * 0.35) * (1 - gasFade) * 0.95
    const bodyScale =
      (1 - 0.1 * crumble) * (1 + 0.1 * gasFade) - 0.05 * Math.max(p - 0.6, 0)
    // 本体の変換 (中心は震え込み、サイズは bodyScale 倍)。ヒビマスクも
    // この同じ変換に追随させる (Issue #98)。
    const bodyCx = gh.cx + jitter
    const bodyCy = gh.cy + jitter * 0.6
    const bodySize = cellSize * bodyScale
    if (bodyAlpha > 0.01) {
      this.drawBlockShape(
        bodyCx,
        bodyCy,
        bodySize,
        gh.value,
        bodyAlpha,
        gh.garbage === true
      )
    }

    // --- 崩壊: ヒビと破片 ----------------------------------------------
    if (p < 0.55) {
      const crackAlpha =
        Math.min(p / 0.15, 1) * (1 - Math.max(p - 0.32, 0) / 0.13)
      if (crackAlpha > 0.01) {
        // ヒビ: 写実アートワークのスプライト (Issue #82)。ベクターの
        // 放射線は「パターン」に見えるため廃止し、生成画像のヒビを
        // バリアント/回転/反転/スケールを ghostRand で散らして貼る。
        // ガラスらしく「暗い溝 + 白い縁」の 2 度描きは、暗色 tint を
        // 少し大きく・ずらした下地 + 白 tint の本描きで再現する。
        // テクスチャが無い環境ではヒビ自体を描かない (フォールバックなし)。
        // Issue #98: ヒビはブロックの表面を走るものなので、輪郭の外へ
        // はみ出してはならない (kako プレイテスト指摘)。テクスチャの
        // 拡大率 (1.35〜1.65 倍) と回転・反転の散らしはそのままに、
        // 両パスとも本体の輪郭 (crackMaskRect) でマスクして切り抜く。
        // ブロックの輪郭でヒビ模様が断ち切られる見え方が狙い通り。
        // マスクの割り当ては ghostRand を消費せず、fx プールの貸し出し
        // 順も変えないため、従来の決定性 (BR-03) は保たれる。
        // マスクは両パスで幾何が同一でもパスごとに別個体を割り当てる:
        // Pixi のレンダラがマスクに紐づく状態を個体単位で持つ可能性に
        // 対する防御で、共有化による結合を避ける。プールのコストは
        // 同時ゴースト 1 個あたり 2 個で上限が決まるため問題にならない。
        // ヒビはガラスの中の傷なので、スプライトの中心もゴースト中心
        // ではなく、そのフレームで描いた本体の中心 (震え込み) に置く:
        // 暗パスは本体中心から +0.8 の溝ずらしを保つ。
        const crackTex = pickEffectTexture(
          getCrackTextures(),
          ghostRand(seed + 101)
        )
        if (crackTex) {
          const rot = ghostRand(seed + 103) * Math.PI * 2
          const flip = ghostRand(seed + 105) < 0.5 ? -1 : 1
          const size = cellSize * (1.35 + 0.3 * ghostRand(seed + 107))
          const denom = Math.max(crackTex.width, crackTex.height)
          const dark = this.nextFxSprite()
          dark.texture = crackTex
          dark.anchor.set(0.5)
          dark.x = bodyCx + 0.8
          dark.y = bodyCy + 0.8
          dark.rotation = rot
          dark.scale.set((flip * size * 1.05) / denom, (size * 1.05) / denom)
          dark.tint = 0x0a1420
          dark.alpha = 0.55 * crackAlpha
          dark.mask = this.nextCrackMask(bodyCx, bodyCy, bodySize)
          dark.visible = true
          const light = this.nextFxSprite()
          light.texture = crackTex
          light.anchor.set(0.5)
          light.x = bodyCx
          light.y = bodyCy
          light.rotation = rot
          light.scale.set((flip * size) / denom, size / denom)
          light.tint = 0xffffff
          light.alpha = 0.9 * crackAlpha
          light.mask = this.nextCrackMask(bodyCx, bodyCy, bodySize)
          light.visible = true
        }
      }
      // 破片: p=0.08 から外側へ飛び、下へ落ちながら回転して消える。
      const fp = Math.max(p - 0.08, 0) / 0.47
      if (fp > 0 && fp < 1) {
        for (let i = 0; i < 9; i++) {
          const a = ghostRand(seed + 21 + i * 3.7) * Math.PI * 2
          const dist =
            easeOutCubic(fp) *
            cellSize *
            (0.25 + 0.3 * ghostRand(seed + 31 + i))
          const drop = fp * fp * cellSize * 0.35
          const x = gh.cx + Math.cos(a) * dist
          const y = gh.cy + Math.sin(a) * dist * 0.7 + drop
          // 細長いガラス片 (正三角形にしない)。
          const s = cellSize * 0.075 * (1 - fp * 0.5)
          const rot = a + fp * 3 * (ghostRand(seed + 41 + i) - 0.5)
          const x1 = x + Math.cos(rot) * s * 1.5
          const y1 = y + Math.sin(rot) * s * 1.5
          const x2 = x + Math.cos(rot + 2.7) * s * 0.55
          const y2 = y + Math.sin(rot + 2.7) * s * 0.55
          const x3 = x + Math.cos(rot + 3.6) * s * 0.55
          const y3 = y + Math.sin(rot + 3.6) * s * 0.55
          // 半分は色ガラス片、半分は光を拾う白っぽい片。
          fx.poly([x1, y1, x2, y2, x3, y3]).fill({
            color: i % 2 === 0 ? color : 0xdff4ff,
            alpha: 0.7 * (1 - fp),
          })
        }
      }
    }

    // --- 気化: ブロック色の発光 -----------------------------------------
    if (p > 0.28 && p < 0.75) {
      const gp = (p - 0.28) / 0.47
      const glow = Math.sin(gp * Math.PI) // 0→1→0
      const r = cellSize * (0.35 + 0.5 * gp)
      // 発光: アートワークスプライト (Issue #82)。層状のベクター円は
      // 「丸のパターン」に見えるため廃止し、生成画像の柔らかい光を
      // ブロック色 tint で貼る。白い芯は同スプライトの小さい白 tint
      // 重ねで残す。テクスチャが無い環境では発光自体を描かない。
      const glowTex = pickEffectTexture(
        getGlowTextures(),
        ghostRand(seed + 111)
      )
      if (glowTex) {
        const denom = Math.max(glowTex.width, glowTex.height)
        const diameter = r * 2 * 1.15
        const halo = this.nextFxSprite()
        halo.texture = glowTex
        halo.anchor.set(0.5)
        halo.x = gh.cx
        halo.y = gh.cy
        halo.rotation = ghostRand(seed + 113) * Math.PI * 2
        halo.scale.set(diameter / denom)
        halo.tint = color
        halo.alpha = 0.6 * glow
        halo.visible = true
        const core = this.nextFxSprite()
        core.texture = glowTex
        core.anchor.set(0.5)
        core.x = gh.cx
        core.y = gh.cy
        core.rotation = halo.rotation
        core.scale.set((diameter * 0.45) / denom)
        core.tint = 0xffffff
        core.alpha = 0.5 * glow
        core.visible = true
      }
      // 光る微粒子: 雲の中で漂いながら明滅する。
      for (let i = 0; i < 6; i++) {
        const a = ghostRand(seed + 51 + i * 3.3) * Math.PI * 2
        const rr = r * (0.25 + 0.55 * ghostRand(seed + 61 + i * 2.9))
        const x = gh.cx + Math.cos(a + gp * 1.5) * rr
        const y = gh.cy + Math.sin(a + gp * 1.5) * rr - gp * cellSize * 0.12
        const twinkle = 0.5 + 0.5 * Math.sin(nowMs * 0.02 + i * 2.1 + gh.phase)
        fx.circle(x, y, 1.6).fill({
          color: 0xffffff,
          alpha: 0.7 * glow * twinkle,
        })
      }
    }

    // --- 泡化: ガスの位置から泡が生まれて上昇する ------------------------
    if (p > 0.55) {
      const bp = (p - 0.55) / 0.45
      for (let i = 0; i < 5; i++) {
        // 泡ごとに出現タイミングを少しずらす (一斉に出ない)。
        const local = Math.min(Math.max(bp * 1.35 - i * 0.09, 0), 1)
        if (local <= 0) continue
        const ox = (ghostRand(seed + 71 + i * 4.3) - 0.5) * cellSize * 0.5
        const oy = (ghostRand(seed + 81 + i * 3.9) - 0.5) * cellSize * 0.4
        const rise = easeOutCubic(local) * cellSize * 2.1
        const wobble = Math.sin(local * 9 + i * 1.9 + gh.phase) * 3 * local
        const x = gh.cx + ox + wobble
        const y = gh.cy + oy - rise
        const radius = 2 + 3.2 * local + ghostRand(seed + 91 + i) * 1.6
        // 水中専用 (Issue #82): 泡の上端が水面 (盤面 y=0) を越えては
        // ならない。水面へ近づいたらフェードし、上端が水面に達した
        // 泡は描かない (row 0 のゴーストは上昇量が大きいため必須)。
        const clearance = y - radius
        if (clearance <= 0) continue
        const surfaceFade = Math.min(1, clearance / (cellSize * 0.45))
        const alpha =
          Math.sin(Math.min(local * 1.15, 1) * Math.PI) * 0.9 * surfaceFade
        // 泡: アートワークスプライト (Issue #82)。ベクターの輪+点は廃止。
        // テクスチャが無い環境では泡自体を描かない (フォールバックなし)。
        const bubbleTex = pickEffectTexture(
          getBubbleTextures(),
          ghostRand(seed + 121 + i * 1.7)
        )
        if (!bubbleTex) continue
        const s = this.nextFxSprite()
        s.texture = bubbleTex
        s.anchor.set(0.5)
        s.x = x
        s.y = y
        s.rotation = ghostRand(seed + 131 + i * 2.3) * Math.PI * 2
        s.scale.set((radius * 2) / Math.max(bubbleTex.width, bubbleTex.height))
        s.tint = 0xffffff
        s.alpha = alpha
        s.visible = true
      }
    }
  }

  /** スプライトプールから次の 1 枚を取り出す (必要なら生成する)。 */
  private nextSprite(): Sprite {
    let sprite = this.spritePool[this.spriteCursor]
    if (!sprite) {
      sprite = new Sprite()
      sprite.visible = false
      this.addChild(sprite)
      this.spritePool.push(sprite)
    }
    this.spriteCursor++
    return sprite
  }

  /** 積みセル (はみ出し含む) の (col, row) に対応する visuals のキー。 */
  private settledVisualKey(state: GameState, col: number, row: number): number {
    return row < 0 ? overflowPositionKey(col, row) : row * state.cols + col
  }

  /**
   * 重力で下へ動いた積みセルの補間状態を新しい論理位置へ引き継ぐ
   * (Issue #164)。
   *
   * ロック直後の settle (Issue #143) と消去後の連鎖重力 (Issue #107) は
   * 論理的には 1 ステップ = 1 セルずつセルを沈める。補間状態は論理位置
   * キーで保持されるため、引き継ぎが無いと 1 セル動くたびに visual が
   * 破棄 → 新位置で「目標の 14px 上・速度 0」から作り直され、描画が
   * 毎ステップ (セルサイズ − 14) px 跳ぶ (ガクガクの原因)。
   *
   * ここでは前回 draw の列内セル並び (スナップショット) と今フレームの
   * 並びを純粋関数 {@link matchGravityVisualTransfers} で対応付け、
   * 対応したセルの visual (描画位置・速度ごと) を新しいキーへ移し替える。
   * 既存の位置バネがステップを跨いで連続するため、複数ステップの
   * 沈み込みは 1 回の滑らかな落下になり、バネの目標は論理位置そのもの
   * なので最終セルへ正確に収束する (残留オフセットは積みブロックの
   * 漂い ±0.7px のみ)。論理タイミング (`GRAVITY_STEP_DELAY_MS`)・
   * 判定には一切触れない、描画レイヤーだけの処理。
   *
   * 引き継ぎの対象外 (従来経路のまま):
   * - 消去されたセル: notifyCleared が visual を破棄済みなので前側の
   *   候補から外れる (ゴーストは従来通り notifyCleared だけが作る)。
   * - 着地したピースのセル: 前フレームの盤面スナップショットに無い
   *   ため対応付かず、spawnCellVisual の falling 引き継ぎ (#68/#110)
   *   が従来通り担う。
   * - 初期配置・復元・手構築の差し替え: スナップショットが無い
   *   (初回 draw / setState 直後) か、落下量が上限を超えるため
   *   対応付かず、従来の「14px 上から生成」になる。
   */
  private transferSettledVisuals(state: GameState): void {
    // 今フレームの列内セル並び (はみ出しは負 row で盤面セルの上に並ぶ)。
    const current = new Map<number, GravityCellRef[]>()
    const pushCell = (col: number, row: number, value: BlockValue): void => {
      const list = current.get(col)
      if (list) list.push({ row, value })
      else current.set(col, [{ row, value }])
    }
    for (const o of overflowCellsOf(state)) pushCell(o.col, o.row, o.value)
    for (let r = 0; r < state.rows; r++) {
      for (let c = 0; c < state.cols; c++) {
        const cell = state.board[r][c]
        if (cell !== null) pushCell(c, r, cell)
      }
    }
    for (const list of current.values()) list.sort((a, b) => a.row - b.row)

    const prev = this.prevSettledColumns
    this.prevSettledColumns = current
    if (prev === null) return

    // 移し替えは 2 段階で行う: 先に全ての移動元を取り除いてから
    // 移動先へ書き込む。1 件ずつ移すと、ランが一斉に沈むケースで
    // 「移動先 = 別のセルの移動元」が先に上書きされ、visual が連鎖的に
    // ずれてしまう (移動元の visual を移動先から再取得してしまう)。
    const moving: { toKey: number; visual: CellVisual }[] = []
    for (const [col, nextCells] of current) {
      const prevCells = prev.get(col)
      if (!prevCells) continue
      // 補間状態が現存するセルだけを前側の候補にする。消去されたセルは
      // notifyCleared で visual が破棄されているため、ここで自然に
      // 除外される (消えたセルの visual を別セルへ誤配しない)。
      const prevWithVisual = prevCells.filter(cell =>
        this.visuals.has(this.settledVisualKey(state, col, cell.row))
      )
      if (prevWithVisual.length === 0) continue
      for (const transfer of matchGravityVisualTransfers(
        prevWithVisual,
        nextCells
      )) {
        if (transfer.fromRow === transfer.toRow) continue
        const fromKey = this.settledVisualKey(state, col, transfer.fromRow)
        const visual = this.visuals.get(fromKey)
        if (!visual) continue
        moving.push({
          toKey: this.settledVisualKey(state, col, transfer.toRow),
          visual,
        })
        this.visuals.delete(fromKey)
      }
    }
    for (const { toKey, visual } of moving) {
      this.visuals.set(toKey, visual)
    }
  }

  /**
   * 積みブロックの補間状態を生成する。
   *
   * - 直前まで落下中だったブロックが同じ列にいれば、その描画位置と
   *   速度を引き継ぐ (着地が「カクッ」と止まらず沈み込む)。
   * - それ以外 (連鎖落下・初期配置) は少し上からバネで落ち着かせる。
   * 変形 (スクアッシュ) は付けない: 硬いガラスは潰れない (Issue #106)。
   */
  private spawnCellVisual(
    col: number,
    targetX: number,
    targetY: number
  ): CellVisual {
    const fv = this.fallingVisual
    // 引き継ぎは「着地した前ブロック」の補間状態からのみ行う。
    // 現在落下中の別ブロックの補間状態は対象外 (Issue #68)。
    const currentFalling = this.state?.fallingBlock ?? null
    // 多セルピース (Issue #110): 着地したピースの各セルは、アンカーの
    // 補間位置に「自分の目標 − アンカーの着地目標」の差分を足した位置
    // から引き継ぐ (ピース全体が rigid に沈み込む)。アンカーの着地目標は
    // 列が owner.col (整数で正確)、行は最後の落下目標を最寄りのセルへ
    // 丸めたもの (着地時に row は着地行へスナップされるため、最後の
    // 描画目標との差は 1 セル未満)。
    // 引き継ぎ先は着地ピースの実セル位置 (アンカー着地目標 + その
    // セルオフセット) に一致するセルだけに限る (PR #127 レビュー)。
    // 範囲だけで判定すると、着地フレームにたまたま近傍 (2 セル以内)
    // へ現れた無関係なセル (重力落下など) まで落下ピースの補間位置・
    // 速度を引き継いでしまう。1 セルピースではアンカーセル (差分 0)
    // のみが一致し、従来の引き継ぎと完全に一致する。
    if (fv && fv.owner !== currentFalling) {
      const cellSize = this.options.cellSize
      const anchorTargetX = fv.owner.col * cellSize
      const anchorTargetY = Math.round(fv.targetY / cellSize) * cellSize
      const dx = targetX - anchorTargetX
      const dy = targetY - anchorTargetY
      // targetX には着水横揺れ (数 px) が乗りうるため、セル単位へ
      // 丸めてからピースのセルオフセットと照合する。
      const dCol = Math.round(dx / cellSize)
      const dRow = Math.round(dy / cellSize)
      const isPieceCell = fallingCells(fv.owner).some(
        cell => cell.dCol === dCol && cell.dRow === dRow
      )
      if (isPieceCell) {
        return {
          x: fv.x + dx,
          y: fv.y + dy,
          vx: fv.vx,
          vy: fv.vy,
          phase: col * 2.39 + targetY * 0.013,
        }
      }
    }
    return {
      x: targetX,
      y: targetY - 14,
      vx: 0,
      vy: 0,
      phase: col * 2.39 + targetY * 0.013,
    }
  }

  /**
   * (row, col) セルの横揺れオフセット [px] を返す。
   *
   * 全 shake エントリを線形に走査し、対象セルにマッチするものを
   * `sin(2π * f * t) * (1 - age) * amplitude` で合算する。
   * 同セルへの多重登録は重ね合わせる (短時間に複数着水するケースは
   * 現状想定外なので問題視しない)。
   */
  private computeShakeOffset(row: number, col: number, nowMs: number): number {
    let offset = 0
    for (const s of this.shakes) {
      if (s.row !== row || s.col !== col) continue
      const ageMs = nowMs - s.startMs
      if (ageMs < 0 || ageMs >= SHAKE_DURATION_MS) continue
      const tSec = ageMs / 1000
      const decay = 1 - ageMs / SHAKE_DURATION_MS
      offset +=
        Math.sin(2 * Math.PI * SHAKE_FREQ_HZ * tSec) *
        decay *
        SHAKE_AMPLITUDE_PX
    }
    return offset
  }

  /**
   * ブロック形状だけを中心 (cx, cy) に描く (テキスト無し)。
   * ゴースト・残像用。サイズは cellSize 基準の倍率で拡縮する。
   */
  private drawBlockShape(
    cx: number,
    cy: number,
    sizePx: number,
    value: BlockValue,
    alpha: number,
    garbage: boolean = false
  ): void {
    const texture = this.useGlass
      ? garbage
        ? getGarbageGlassBlockTexture(value)
        : getGlassBlockTexture(value)
      : null
    if (texture) {
      // ガラススプライトで形だけを引く (数字も含むが α で溶ける前提)。
      const sprite = this.nextSprite()
      sprite.texture = texture
      sprite.anchor.set(0.5)
      sprite.x = cx
      sprite.y = cy
      // テクスチャ 1 枚 = 1 セル分 (余白込み) なので、そのまま sizePx で出す。
      sprite.width = sizePx
      sprite.height = sizePx
      sprite.alpha = alpha
      sprite.visible = true
      return
    }
    const { cellSize } = this.options
    const color = garbage ? GARBAGE_BLOCK_COLOR : BLOCK_COLORS[value]
    const ratio = sizePx / cellSize
    const pad = 0.75 * ratio
    const inner = sizePx - pad * 2
    const x = cx - sizePx / 2
    const y = cy - sizePx / 2
    const radius = 8 * ratio
    const g = this.graphics
    g.roundRect(x + pad, y + pad, inner, inner, radius).fill({ color, alpha })
    // お邪魔は曇りガラス (Issue #48): 白いツヤの重ねは引かず、
    // マットな灰色の面のままにする (ガラス版の質感と揃える)。
    if (!garbage) {
      g.roundRect(x + pad, y + pad, inner, inner, radius).fill({
        color: 0xffffff,
        alpha: 0.08 * alpha,
      })
    }
  }

  /**
   * 単一ブロックを描画する。(x, y) はセル左上。
   * ブロックは変形しない (硬いガラス、Issue #106)。動きは位置の
   * バネ補間だけで表現し、形は常に正方形のままにする。
   */
  private drawBlock(
    x: number,
    y: number,
    value: BlockValue,
    textIndex: number,
    garbage: boolean = false
  ): void {
    const { cellSize } = this.options
    // お邪魔由来 (garbage) は値によらずグレー (Issue #159)。さらに
    // Issue #48 で質感も通常ブロックと変える: ガラス版は曇りガラス
    // テクスチャ、ベクター版は白いツヤの重ねを引かないマットな面。
    // 数字 (エンボス / テキスト) の描き方は通常ブロックと同一。
    const color = garbage ? GARBAGE_BLOCK_COLOR : BLOCK_COLORS[value]

    // ブロック本体。v4 で余白を 2px → 0.75px に詰め、隣接ブロックとの
    // 隙間を 4px → 1.5px にした (積んだサイコロのように密に接する見え方)。
    // ガラスブロックテクスチャ側の pad と必ず一致させること。
    const pad = 0.75
    const radius = 8
    const innerSize = cellSize - pad * 2
    const drawX = x + cellSize / 2 - innerSize / 2
    const drawY = y + pad

    // v3: ガラススプライトが使える場合は、事前レンダリング済みの
    // 半透明ガラスサイコロテクスチャ (数字のエンボス込み) で表示する。
    // テクスチャ内での本体の占有率 (46.5/48) に合わせて拡縮し、
    // 本体の下端中心をアンカーにする。
    const texture = this.useGlass
      ? garbage
        ? getGarbageGlassBlockTexture(value)
        : getGlassBlockTexture(value)
      : null
    if (texture) {
      const sprite = this.nextSprite()
      sprite.texture = texture
      const bodyFraction =
        (GLASS_TEXTURE_LOGICAL_SIZE - pad * 2) / GLASS_TEXTURE_LOGICAL_SIZE
      sprite.anchor.set(0.5, (pad + innerSize) / GLASS_TEXTURE_LOGICAL_SIZE)
      sprite.x = x + cellSize / 2
      sprite.y = drawY + innerSize
      sprite.width = innerSize / bodyFraction
      sprite.height = innerSize / bodyFraction
      sprite.alpha = 1
      sprite.visible = true
      return
    }

    const g = this.graphics
    g.roundRect(drawX, drawY, innerSize, innerSize, radius).fill({ color })

    // 斜光ライティング (Issue #31)。左上から光源が当たっている想定で:
    //   - 全体に薄い白ハイライト (ガラス越しの光の散乱)
    //   - 上半分に追加の白ハイライト (上面が明るい)
    //   - 下半分に薄い黒の影 (下面が暗い)
    // DESIGN.md の Block Colors を変えずに、alpha を控えめにして識別性を保つ。
    // お邪魔は曇りガラス (Issue #48) なので白いツヤの 2 層は引かず、
    // 不透明な灰色の面 + 下半分の影だけでマットに読ませる。
    if (!garbage) {
      g.roundRect(drawX, drawY, innerSize, innerSize, radius).fill({
        color: 0xffffff,
        alpha: 0.08,
      })
      g.roundRect(drawX, drawY, innerSize, innerSize / 2, radius).fill({
        color: 0xffffff,
        alpha: 0.1,
      })
    }
    g.roundRect(
      drawX,
      drawY + innerSize / 2,
      innerSize,
      innerSize / 2,
      radius
    ).fill({
      color: 0x000000,
      alpha: 0.18,
    })

    // 数字テキスト (中央寄せ)。
    const text = this.textPool[textIndex]
    text.text = String(value)
    text.x = x + cellSize / 2
    text.y = drawY + innerSize / 2
    text.scale.set(1)
    text.visible = true
  }

  private ensureTextPool(needed: number): void {
    while (this.textPool.length < needed) {
      const t = new Text({
        text: '',
        style: {
          fontFamily: 'Inter, system-ui, sans-serif',
          fontSize: 20,
          fontWeight: '700',
          fill: UI_TEXT_PRIMARY,
          align: 'center',
        },
      })
      t.anchor.set(0.5)
      t.visible = false
      this.addChild(t)
      this.textPool.push(t)
    }
  }
}
