/**
 * ビーカー外側ガラスの結露 (Issue #82 第2期)。
 *
 * ゲームプレイとは無関係の「生活感」: 容器の外側のガラス面に小さな
 * 水滴が現れて少しずつ育ち、たまに 1 つがガラスを伝って流れ落ちる。
 * 置き場所は Issue #94 で見直した: 結露は冷たい部分 = 水に触れている
 * ガラス面に付くので、水域の前面ガラス (盤面矩形の内側 = 容器の
 * 外側表面) が主な置き場所で、左右のガラス余白と水面より上の
 * ガラス帯にも出る。前面の滴は小さく・薄く抑え (専用上限)、
 * ブロック・数字・水面ラインの可読性を損なわない。
 * あわせて Issue #92: 滴の描画範囲の全域がビーカーの実シルエット
 * (プレート画像から実測した外形プロファイル) の内側に収まること
 * も保証する。プレート矩形の内側でもシルエットの外 (左右上隅や
 * 薄い右壁の外側など) には置かず、流下中も壁の輪郭に沿わせる。
 * シルエット制約は滴の中心ではなくスプライトの描画範囲 (extent)
 * で保証する: スポーン位置は滴ごとの最大半径でクランプする。
 * 上帯から流れ始めた滴は同一ガラス面の続きとして水面ライン
 * (y=0) を越えて前面へ移ってよい (Issue #94 で許可に変更。従来は
 * y=0 手前で消していた) が、越えた時点で前面側の扱い (サイズ・
 * alpha 上限と前面の消去条件) に切り替える。前面を流下する滴は
 * 表面に沿って下り、ビーカー底部のシルエットを越える前に消す。
 *
 * 座標は盤面ローカル (盤面左上 = (0,0)、水面 = y=0)。プレートの
 * 外形矩形は `BeakerPlate` と同じ逆算 (プレート写真の水域
 * {@link BEAKER_INNER} が盤面矩形に一致) で比率だけから導くため、
 * テクスチャ実寸には依存しない。
 *
 * ライフサイクル (滴ごと):
 * - 出現: 小さくフェード/スケールインする。
 * - 成長: 数秒かけて 1.3〜1.6 倍までゆっくり育つ。
 * - 静止: そのまま留まる。一定間隔の抽選で「流れ」が始まることがある。
 * - 流れ: 重力で加速しながら下へ滑り、少し伸びて薄くなり、
 *   一定距離を流れるかプレート下部に達したら消える。
 * - 流れなかった滴は最大静止時間を過ぎるとフェードアウトして消える。
 *
 * スポーン間隔・位置はすべて乱数で、ループして見えないようにしている。
 * RNG は決定論的テストのため差し替え可能 (`Math.random` 互換)。
 */
import { Container, Sprite } from 'pixi.js'
import {
  getCondensationTextures,
  pickEffectTexture,
} from '../../assets/effects'
import {
  BEAKER_INNER,
  BEAKER_SILHOUETTE_PROFILE,
  beakerSilhouetteAt,
} from '../../assets/plates'
import type { RandomSource } from './BubbleParticleSystem'

/**
 * 同時に存在する結露滴の最大数。
 * Issue #94: 実プレイで「頻度が高すぎる」との指摘を受け 6 → 3 に削減。
 */
export const CONDENSATION_MAX_ALIVE = 3
/**
 * スポーン間隔 [ms] の範囲。
 * Issue #94: 1400〜3800 → 7000〜16000 と大幅に間引いた (まばらな regime)。
 */
export const CONDENSATION_SPAWN_INTERVAL_MIN_MS = 7000
export const CONDENSATION_SPAWN_INTERVAL_MAX_MS = 16000
/** 滴の表示幅 [px] の範囲 (成長前の基準サイズ)。 */
export const CONDENSATION_SIZE_MIN_PX = 9
export const CONDENSATION_SIZE_MAX_PX = 16
/** 成長倍率の範囲 (基準サイズ × この倍率まで育つ)。 */
export const CONDENSATION_GROWTH_MIN = 1.3
export const CONDENSATION_GROWTH_MAX = 1.6
/** 成長にかかる時間 [ms] の範囲。 */
export const CONDENSATION_GROW_MS_MIN = 4000
export const CONDENSATION_GROW_MS_MAX = 9000
/** 出現時のフェードイン時間 [ms]。 */
export const CONDENSATION_FADE_IN_MS = 800
/** 「流れ」抽選の間隔 [ms] と、1 回あたりの開始確率。 */
export const CONDENSATION_RUN_CHECK_INTERVAL_MS = 1000
/** Issue #94: 流れ開始もレアに (0.16 → 0.08)。 */
export const CONDENSATION_RUN_CHANCE_PER_CHECK = 0.08
/** 静止の最大時間 [ms]。過ぎたら (流れなくても) フェードアウトする。 */
export const CONDENSATION_SIT_MAX_MS = 14000
/** フェードアウト時間 [ms]。 */
export const CONDENSATION_FADE_OUT_MS = 900
/** 流れの加速度 [px/s^2] と初速 [px/s]。 */
export const CONDENSATION_RUN_ACCEL_PX_PER_S2 = 300
export const CONDENSATION_RUN_INITIAL_VY_PX_PER_S = 12
/** 流れの最大距離 [px]。これだけ流れたら消える。 */
export const CONDENSATION_RUN_MAX_DISTANCE_PX = 150
/** 流れ中の縦伸び倍率の上限。 */
export const CONDENSATION_RUN_MAX_ELONGATE = 1.6
/**
 * 結露アートワークの縦横比 (高さ/幅) の最大値。実測は最大で
 * 96/77 ≈ 1.247 (fx-condensation-2.png) で、これを上回る保守値。
 * 描画範囲 (extent) の縦半分は「表示幅 × 本比 × 伸び倍率 / 2」で見積もる。
 */
export const CONDENSATION_TEXTURE_MAX_ASPECT = 1.25
/** 滴の基本 alpha。 */
export const CONDENSATION_BASE_ALPHA = 0.85
/** 前面 (水域の前面ガラス) の滴の基準サイズ [px] の範囲 (Issue #94)。 */
export const CONDENSATION_FRONT_SIZE_MIN_PX = 6
export const CONDENSATION_FRONT_SIZE_MAX_PX = 7.5
/**
 * 前面の滴の表示幅の上限 [px] (Issue #94): 基準サイズ × 成長倍率の
 * 最大値。前面帯の基準サイズ上限 × 成長上限 (7.5 × 1.6 = 12) と
 * 一致する。他帯からフォールバックしてきた滴がこの上限を超える
 * 場合は前面に置かず、上帯の滴が流下して前面へ移る際もこの上限に
 * 合わせて縮める。
 */
export const CONDENSATION_FRONT_MAX_DISPLAY_PX = 12
/**
 * 前面表示幅の境界比較に使う浮動小数点誤差の許容幅 [px] (Issue #94)。
 * 成長倍率は `1.3 + roll × (1.6 − 1.3)` で計算され、`1.6 − 1.3` が
 * 0.30000000000000004 になるため、数学的にちょうど 12px の滴
 * (例: 基準サイズ 9px × 倍率 4/3) が 12.000000000000002px と
 * 計算され、`> 12` だけで判定すると誤って棄却・縮小してしまう。
 * 仕様 (DT-A) は「12.0 は可、> 12 のみ不可」なので、浮動小数点誤差
 * (この規模では 1e-12px 程度) より十分大きく、仕様上の最小の
 * 超過幅 (12.001px の 0.001px) より十分小さい 1e-9px を許容する。
 */
export const CONDENSATION_FRONT_DISPLAY_EPSILON_PX = 1e-9
/** 前面の滴の alpha 上限 (Issue #94)。基本 alpha (0.85) より低く控えめにする。 */
export const CONDENSATION_FRONT_ALPHA = 0.5
/** プレート外周から滴の中心を離す余白 [px]。 */
export const CONDENSATION_PLATE_MARGIN_PX = 6
/**
 * 水面ライン (y=0) から上帯の滴の中心を離す最小余白 [px]。
 * 描画範囲での保証はスポーン時の半径クランプが上乗せする
 * ({@link CondensationSystem} の spawnDroplet 参照)。
 */
export const CONDENSATION_WATERLINE_MARGIN_PX = 6
/**
 * 盤面矩形の左右端から滴の中心を離す最小余白 [px] (ガラス余白の
 * 内側境界)。描画範囲での保証はスポーン時の半径クランプが上乗せする。
 */
export const CONDENSATION_BOARD_MARGIN_PX = 3

export interface PlateRect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * プレート写真の外形矩形 (盤面ローカル、純粋関数)。
 * `BeakerPlate` がスプライトに適用するのと同じ逆算を比率だけで行う:
 * 写真の水域 (BEAKER_INNER) が盤面矩形 (boardWidth × boardHeight) に
 * 一致するので、外形は盤面を 1/(right-left) 倍・1/(bottom-top) 倍に
 * 広げ、左上を (-left, -top) 分ずらした矩形になる。
 */
export function plateOuterRect(
  boardWidth: number,
  boardHeight: number
): PlateRect {
  const width = boardWidth / (BEAKER_INNER.right - BEAKER_INNER.left)
  const height = boardHeight / (BEAKER_INNER.bottom - BEAKER_INNER.top)
  return {
    x: -BEAKER_INNER.left * width,
    y: -BEAKER_INNER.top * height,
    width,
    height,
  }
}

/** 滴を置ける帯 (盤面ローカル矩形)。 */
export interface CondensationRegion {
  x: number
  y: number
  width: number
  height: number
  /** 帯の種類。スポーン時の半径クランプの方向を決める。 */
  side: 'left' | 'right' | 'top' | 'front'
}

/**
 * 帯抽選の重み (Issue #94)。結露は冷たい面 = 水に触れている前面
 * ガラスに付くという物理観から front を最も重くする。
 */
export const CONDENSATION_REGION_WEIGHTS: Readonly<
  Record<CondensationRegion['side'], number>
> = {
  front: 5,
  top: 2,
  left: 2,
  right: 1,
}

/**
 * 重み付きで帯を 1 つ選ぶ (純粋関数、Issue #94)。
 * `roll` は [0, 1) の乱数。帯が無ければ null。
 */
export function pickCondensationRegion(
  regions: readonly CondensationRegion[],
  roll: number
): CondensationRegion | null {
  if (regions.length === 0) return null
  const total = regions.reduce(
    (sum, r) => sum + CONDENSATION_REGION_WEIGHTS[r.side],
    0
  )
  let rest = roll * total
  for (const region of regions) {
    rest -= CONDENSATION_REGION_WEIGHTS[region.side]
    if (rest < 0) return region
  }
  return regions[regions.length - 1]
}

/**
 * 滴の描画範囲の半分 [px] (純粋関数)。
 * 表示幅 `widthPx` のスプライトは横が `1/sqrt(elongate)` 倍・縦が
 * テクスチャ縦横比 × `elongate` 倍に描かれる (update のスケール計算と
 * 同じ式) ため、中心からの食み出しはこの半分ずつになる。
 */
export function condensationHalfExtents(
  widthPx: number,
  elongate: number
): { halfWidth: number; halfHeight: number } {
  return {
    halfWidth: widthPx / Math.sqrt(elongate) / 2,
    halfHeight: (widthPx * CONDENSATION_TEXTURE_MAX_ASPECT * elongate) / 2,
  }
}

/**
 * 滴が生涯で取りうる描画範囲の半分の最大値 (純粋関数)。
 * 横は伸び無し (elongate=1) が最大、縦は流れ中の最大伸び
 * ({@link CONDENSATION_RUN_MAX_ELONGATE}) が最大。スポーン位置の
 * クランプはこの最悪値で効かせる。
 */
export function condensationMaxHalfExtents(
  baseSizePx: number,
  growthTarget: number
): { halfWidth: number; halfHeight: number } {
  const widthPx = baseSizePx * growthTarget
  return {
    halfWidth: widthPx / 2,
    halfHeight:
      (widthPx *
        CONDENSATION_TEXTURE_MAX_ASPECT *
        CONDENSATION_RUN_MAX_ELONGATE) /
      2,
  }
}

/**
 * 滴同士の最小間隔 [px] (Issue #94)。任意の 2 滴について
 * 「中心間距離 >= r_i + r_j + 本値」がライフサイクル全期間で成り立つ
 * ことを、スポーン時・成長時・流下時の 3 か所で保証する。
 */
export const CONDENSATION_MIN_GAP_PX = 3

/** 非重なり判定に使う滴の円近似 (中心 + 半径)。 */
export interface CondensationCircle {
  x: number
  y: number
  radiusPx: number
}

/**
 * 滴の「半径」[px] (純粋関数、Issue #94): 現在の描画範囲の
 * 最大半分 (max(halfWidth, halfHeight)) とする保守的な円近似。
 */
export function condensationRadiusPx(
  halfWidth: number,
  halfHeight: number
): number {
  return Math.max(halfWidth, halfHeight)
}

/**
 * 滴が生涯で取りうる半径の最大値 [px] (純粋関数、Issue #94):
 * {@link condensationMaxHalfExtents} の最大半分。スポーン時の
 * 干渉チェックはこの最悪値で効かせる。
 */
export function condensationMaxRadiusPx(
  baseSizePx: number,
  growthTarget: number
): number {
  const half = condensationMaxHalfExtents(baseSizePx, growthTarget)
  return condensationRadiusPx(half.halfWidth, half.halfHeight)
}

/**
 * 2 つの円が最小間隔を保って離れているか (純粋関数、Issue #94)。
 * 中心間距離 >= r_a + r_b + gapPx のとき true。
 */
export function condensationCirclesClear(
  a: CondensationCircle,
  b: CondensationCircle,
  gapPx: number = CONDENSATION_MIN_GAP_PX
): boolean {
  const dx = a.x - b.x
  const dy = a.y - b.y
  const minDistance = a.radiusPx + b.radiusPx + gapPx
  return dx * dx + dy * dy >= minDistance * minDistance
}

/**
 * 成長の上限倍率 (純粋関数、Issue #94): 位置固定の滴が、現在の
 * 半径を持つ他の滴に触れる手前で成長を頭打ちにするための上限。
 * 成長中の滴の半径は「基準サイズ × 倍率 × テクスチャ縦横比 / 2」
 * (伸び無し elongate=1 で縦半分が支配的) と比例するため、
 * 各隣接滴について (距離 − 相手の半径 − 最小間隔) / 単位半径 の
 * 最小値が上限になる。隣接滴が無ければ Infinity。
 */
export function condensationGrowthLimit(
  self: { x: number; y: number; baseSizePx: number },
  others: readonly CondensationCircle[]
): number {
  const unitRadiusPx = (self.baseSizePx * CONDENSATION_TEXTURE_MAX_ASPECT) / 2
  if (!(unitRadiusPx > 0)) return Infinity
  let limit = Infinity
  for (const o of others) {
    const distance = Math.hypot(self.x - o.x, self.y - o.y)
    limit = Math.min(
      limit,
      (distance - o.radiusPx - CONDENSATION_MIN_GAP_PX) / unitRadiusPx
    )
  }
  // 防御的な下限クランプ: 隣接滴と既に重なっている等の到達不能な
  // 状態でも負値を返さない。負の倍率が表示幅を負にしてスプライトを
  // 反転させる事故を、純粋関数側で構造的に防ぐ。
  return Math.max(0, limit)
}

/**
 * 滴の中心 x の許容範囲 (純粋関数、Issue #92): 中心 y・描画範囲の
 * 半分 (halfWidth / halfHeight) に対して、描画範囲の全域が
 * ビーカー外形シルエット ({@link beakerSilhouetteAt}) の内側に
 * 収まる中心 x の範囲を返す。収まる位置が無い (範囲の高さに
 * ガラスが無い、または滴がその高さのガラス幅より大きい) 場合は null。
 *
 * シルエットは v 方向に形が変わる (底の丸み) ため、範囲の上下端と
 * その間にあるプロファイル節点すべてで左右端を評価し、最も内側の
 * 値 (左端は最大、右端は最小) で判定する。
 */
export function silhouetteCentreRangeX(
  boardWidth: number,
  boardHeight: number,
  y: number,
  halfWidth: number,
  halfHeight: number
): { minX: number; maxX: number } | null {
  if (halfWidth < 0 || halfHeight < 0) return null
  const plate = plateOuterRect(boardWidth, boardHeight)
  const vTop = (y - halfHeight - plate.y) / plate.height
  const vBottom = (y + halfHeight - plate.y) / plate.height
  const vs = [vTop, vBottom]
  for (const knot of BEAKER_SILHOUETTE_PROFILE) {
    if (knot.v > vTop && knot.v < vBottom) vs.push(knot.v)
  }
  let leftMax = -Infinity
  let rightMin = Infinity
  for (const v of vs) {
    const s = beakerSilhouetteAt(v)
    if (!s) return null
    leftMax = Math.max(leftMax, s.left)
    rightMin = Math.min(rightMin, s.right)
  }
  const minX = plate.x + leftMax * plate.width + halfWidth
  const maxX = plate.x + rightMin * plate.width - halfWidth
  if (minX > maxX) return null
  return { minX, maxX }
}

/**
 * 滴を置ける 4 つの帯 (純粋関数):
 * - left / right: 盤面の左右のガラス余白 (縦は水面下も含む全域)。
 * - top: 水面より上のガラス帯 (横はプレート全幅)。
 * - front: 盤面矩形の内側 = 水域の前面ガラス (Issue #94)。容器の
 *   「外側表面」であり盤面の上への重なりではない (描画は従来通り
 *   BeakerFrame front より前)。シルエット制約は extent 全域に
 *   従来通り適用される。
 */
export function condensationRegions(
  boardWidth: number,
  boardHeight: number
): CondensationRegion[] {
  const plate = plateOuterRect(boardWidth, boardHeight)
  const m = CONDENSATION_PLATE_MARGIN_PX
  const innerLeft = plate.x + m
  const innerRight = plate.x + plate.width - m
  const innerTop = plate.y + m
  const innerBottom = plate.y + plate.height - m
  const regions: CondensationRegion[] = [
    {
      x: innerLeft,
      y: innerTop,
      width: Math.max(0, -CONDENSATION_BOARD_MARGIN_PX - innerLeft),
      height: Math.max(0, innerBottom - innerTop),
      side: 'left',
    },
    {
      x: boardWidth + CONDENSATION_BOARD_MARGIN_PX,
      y: innerTop,
      width: Math.max(
        0,
        innerRight - (boardWidth + CONDENSATION_BOARD_MARGIN_PX)
      ),
      height: Math.max(0, innerBottom - innerTop),
      side: 'right',
    },
    {
      x: innerLeft,
      y: innerTop,
      width: Math.max(0, innerRight - innerLeft),
      height: Math.max(0, -CONDENSATION_WATERLINE_MARGIN_PX - innerTop),
      side: 'top',
    },
    {
      x: 0,
      y: 0,
      width: boardWidth,
      height: boardHeight,
      side: 'front',
    },
  ]
  return regions.filter(r => r.width > 4 && r.height > 4)
}

type DropletPhase = 'growing' | 'sitting' | 'running' | 'fading'

interface CondensationDroplet {
  sprite: Sprite
  x: number
  y: number
  /** 基準表示幅 [px] (成長倍率を掛ける前の幅)。 */
  baseSizePx: number
  /** 成長倍率の目標 (1.3〜1.6)。 */
  growthTarget: number
  growMs: number
  ageMs: number
  phase: DropletPhase
  /** 次の「流れ」抽選までの残り [ms]。 */
  runCheckMs: number
  /** 流れの現在速度 [px/s]。 */
  vy: number
  /** 流れた距離 [px]。 */
  runDistancePx: number
  /** フェードアウト経過 [ms]。 */
  fadeMs: number
  /**
   * 前面ガラス上の滴か (Issue #94)。前面スポーンで true になり、
   * 上帯の滴が流下して水面ラインを越えた時点でも true に切り替わる。
   * true の間はサイズ・alpha 上限と消去条件が前面側の扱いになる。
   */
  onFront: boolean
  /** 現在の描画範囲の横半分 [px] (毎フレーム更新、テスト用)。 */
  halfWidthPx: number
  /** 現在の描画範囲の縦半分 [px] (毎フレーム更新、テスト用)。 */
  halfHeightPx: number
}

export class CondensationSystem extends Container {
  private readonly droplets: CondensationDroplet[] = []
  private readonly rng: RandomSource
  private readonly regions: CondensationRegion[]
  private readonly plateBottomY: number
  /** 盤面矩形の幅 [px]。流れガードの「盤面上空か」判定に使う。 */
  private readonly boardWidth: number
  /** 盤面矩形の高さ [px]。シルエット追随の判定に使う (Issue #92)。 */
  private readonly boardHeightPx: number
  private spawnTimerMs: number

  constructor(
    boardWidth: number,
    boardHeight: number,
    rng: RandomSource = Math.random
  ) {
    super()
    this.rng = rng
    this.regions = condensationRegions(boardWidth, boardHeight)
    this.boardWidth = boardWidth
    this.boardHeightPx = boardHeight
    const plate = plateOuterRect(boardWidth, boardHeight)
    this.plateBottomY = plate.y + plate.height - CONDENSATION_PLATE_MARGIN_PX
    this.spawnTimerMs = this.nextSpawnIntervalMs()
  }

  /** 現在生存中の滴数 (テスト用)。 */
  get activeCount(): number {
    return this.droplets.length
  }

  /** 滴の現在位置のスナップショット (テスト用)。 */
  dropletPositions(): { x: number; y: number }[] {
    return this.droplets.map(d => ({ x: d.x, y: d.y }))
  }

  /** 滴の現在のフェーズ列 (テスト用)。 */
  dropletPhases(): DropletPhase[] {
    return this.droplets.map(d => d.phase)
  }

  /**
   * 滴の描画範囲 (中心 + 半分の広がり) のスナップショット (テスト用)。
   * 「盤面矩形の外側」の保証はこの範囲で検証する。
   */
  dropletExtents(): {
    x: number
    y: number
    halfWidth: number
    halfHeight: number
  }[] {
    return this.droplets.map(d => ({
      x: d.x,
      y: d.y,
      halfWidth: d.halfWidthPx,
      halfHeight: d.halfHeightPx,
    }))
  }

  /**
   * 全滴を 1 フレーム進め、スポーンも管理する。
   * 0 以下・非有限の deltaMS は no-op。
   */
  update(deltaMS: number): void {
    if (!Number.isFinite(deltaMS) || deltaMS <= 0) return
    const dt = deltaMS / 1000

    this.spawnTimerMs -= deltaMS
    if (this.spawnTimerMs <= 0) {
      this.spawnTimerMs = this.nextSpawnIntervalMs()
      if (this.droplets.length < CONDENSATION_MAX_ALIVE) {
        this.spawnDroplet()
      }
    }

    for (let i = this.droplets.length - 1; i >= 0; i--) {
      const d = this.droplets[i]
      d.ageMs += deltaMS
      let remove = false

      if (d.phase === 'growing' && d.ageMs >= d.growMs) {
        d.phase = 'sitting'
        d.runCheckMs = CONDENSATION_RUN_CHECK_INTERVAL_MS
      }
      if (d.phase === 'sitting') {
        d.runCheckMs -= deltaMS
        if (d.runCheckMs <= 0) {
          d.runCheckMs = CONDENSATION_RUN_CHECK_INTERVAL_MS
          if (this.rng() < CONDENSATION_RUN_CHANCE_PER_CHECK) {
            d.phase = 'running'
            d.vy = CONDENSATION_RUN_INITIAL_VY_PX_PER_S
          }
        }
        if (
          d.phase === 'sitting' &&
          d.ageMs - d.growMs >= CONDENSATION_SIT_MAX_MS
        ) {
          d.phase = 'fading'
          d.fadeMs = 0
        }
      }

      let growth = 1
      if (d.phase === 'growing' || d.phase === 'sitting') {
        if (d.phase === 'growing') {
          const t = Math.min(1, d.ageMs / d.growMs)
          growth = 1 + (d.growthTarget - 1) * t
        } else {
          growth = d.growthTarget
        }
        // Issue #94: 隣接滴に触れる手前で成長を頭打ちにする。
        // スポーン時に最大半径同士で間隔を保証しているため、
        // 静止した滴同士では通常この上限は目標倍率以上になる。
        // sitting でも同じ上限を効かせるのは到達不能経路への防御で、
        // 到達可能な経路 (上限が目標倍率以上) の挙動は変わらない。
        const others: CondensationCircle[] = []
        for (const o of this.droplets) {
          if (o === d) continue
          others.push({
            x: o.x,
            y: o.y,
            radiusPx: condensationRadiusPx(o.halfWidthPx, o.halfHeightPx),
          })
        }
        growth = Math.min(growth, condensationGrowthLimit(d, others))
      } else {
        growth = d.growthTarget
      }

      const widthPx = d.baseSizePx * growth

      let elongate = 1
      if (d.phase === 'running') {
        d.vy += CONDENSATION_RUN_ACCEL_PX_PER_S2 * dt
        const dy = d.vy * dt
        // 速くなるほど少し縦に伸びる (上限は名前付き定数)。
        elongate = Math.min(CONDENSATION_RUN_MAX_ELONGATE, 1 + d.vy / 400)
        const { halfWidth, halfHeight } = condensationHalfExtents(
          widthPx,
          elongate
        )
        // 移動前の描画範囲の下端が水面ライン (y=0) 以下にあったか。
        // 上帯由来の滴が前面へ移る判定 (後述) に使う。移動前の
        // 下端が既に y=0 より下の滴 (底ガラス帯など、#92 の
        // シルエットクランプで中心 x が盤面範囲内に入る左右帯の
        // 滴を含む) は対象外。
        const wasAboveBoard = d.y + halfHeight <= 0
        // ビーカー外形シルエットに沿わせる (Issue #92): 流下先の
        // 高さで描画範囲がシルエットに収まる中心範囲を求め、
        // x をその範囲へ追随させる (底の丸みで壁が内側へ寄る
        // 区間では滴も内側へ寄る)。収まる位置が無い高さまで
        // 流れたら、シルエットの外に出す前に消す。前面を流下する
        // 滴もこの経路で底部シルエット (BEAKER_SILHOUETTE_BOTTOM_V)
        // を越える前に消える。
        const range = silhouetteCentreRangeX(
          this.boardWidth,
          this.boardHeightPx,
          d.y + dy,
          halfWidth,
          halfHeight
        )
        if (!range) {
          remove = true
        } else {
          d.y += dy
          d.runDistancePx += dy
          d.x = Math.min(range.maxX, Math.max(range.minX, d.x))
          // Issue #94: 上帯の滴が水面ラインを越えて前面へ移る扱い。
          // 同一ガラス面の続きなので許可し、越えた時点で前面側の
          // 扱い (サイズ・alpha 上限、盤面重なりを理由に消さない)
          // に切り替える。従来 (#92 まで) は y=0 手前で消していた。
          const overBoard =
            d.x + halfWidth > 0 && d.x - halfWidth < this.boardWidth
          if (
            !d.onFront &&
            overBoard &&
            wasAboveBoard &&
            d.y + halfHeight > 0
          ) {
            d.onFront = true
            if (
              d.baseSizePx * d.growthTarget >
              CONDENSATION_FRONT_MAX_DISPLAY_PX +
                CONDENSATION_FRONT_DISPLAY_EPSILON_PX
            ) {
              // 縮小後の再計算 (baseSizePx × growthTarget) が浮動
              // 小数点誤差で上限を僅かに超えることがあるが、その
              // 誤差は epsilon 以内であり、以後の表示幅に上限判定は
              // 無い (front 移行は一度きり) ため問題にならない。
              d.baseSizePx = CONDENSATION_FRONT_MAX_DISPLAY_PX / d.growthTarget
            }
          }
          // 底の丸みで内側へ寄せた結果、描画範囲が盤面矩形に
          // 入ってしまう場合も盤面外保証を優先して消す (前面の
          // 滴は盤面の内側が居場所なので対象外)。
          const intersectsBoard =
            !d.onFront &&
            d.x + halfWidth > 0 &&
            d.x - halfWidth < this.boardWidth &&
            d.y + halfHeight > 0 &&
            d.y - halfHeight < this.boardHeightPx
          // Issue #94: 伸びと移動で他の滴と干渉しそうになったら、
          // 重なる前に消す (シルエット消去ガードと同じ流儀)。
          // 判定は移動コミット後の位置・範囲で行うが、remove 時は
          // スプライト位置を同期しないため干渉した姿は描画されない。
          const selfCircle: CondensationCircle = {
            x: d.x,
            y: d.y,
            radiusPx: condensationRadiusPx(halfWidth, halfHeight),
          }
          const hitsOther = this.droplets.some(
            o =>
              o !== d &&
              !condensationCirclesClear(selfCircle, {
                x: o.x,
                y: o.y,
                radiusPx: condensationRadiusPx(o.halfWidthPx, o.halfHeightPx),
              })
          )
          if (
            intersectsBoard ||
            hitsOther ||
            d.runDistancePx >= CONDENSATION_RUN_MAX_DISTANCE_PX ||
            d.y >= this.plateBottomY
          ) {
            remove = true
          }
        }
      }
      if (d.phase === 'fading') {
        d.fadeMs += deltaMS
        if (d.fadeMs >= CONDENSATION_FADE_OUT_MS) remove = true
      }

      const extents = condensationHalfExtents(widthPx, elongate)
      d.halfWidthPx = extents.halfWidth
      d.halfHeightPx = extents.halfHeight

      d.sprite.x = d.x
      d.sprite.y = d.y
      // 表示幅が widthPx になる一様スケールを基準に、流れ中は縦に
      // 伸ばし (elongate)、横はその平方根で少し細くする。
      const texW = d.sprite.texture?.width || 96
      const baseScale = widthPx / texW
      d.sprite.scale.set(baseScale / Math.sqrt(elongate), baseScale * elongate)

      // Issue #94: 前面の滴は alpha 上限も控えめにする。
      let alpha = d.onFront ? CONDENSATION_FRONT_ALPHA : CONDENSATION_BASE_ALPHA
      if (d.ageMs < CONDENSATION_FADE_IN_MS) {
        alpha *= d.ageMs / CONDENSATION_FADE_IN_MS
      }
      if (d.phase === 'running') {
        alpha *= Math.max(
          0,
          1 - d.runDistancePx / CONDENSATION_RUN_MAX_DISTANCE_PX
        )
      }
      if (d.phase === 'fading') {
        alpha *= Math.max(0, 1 - d.fadeMs / CONDENSATION_FADE_OUT_MS)
      }
      d.sprite.alpha = alpha

      if (remove) {
        d.sprite.destroy()
        this.droplets.splice(i, 1)
      }
    }
  }

  /** Container 破棄。生存中の Sprite も明示的に destroy する。 */
  destroy(
    options?:
      | boolean
      | { children?: boolean; texture?: boolean; textureSource?: boolean }
  ): void {
    for (const d of this.droplets) {
      d.sprite.destroy()
    }
    this.droplets.length = 0
    super.destroy(options)
  }

  // ----------------------------------------------------------------------
  // private
  // ----------------------------------------------------------------------

  private nextSpawnIntervalMs(): number {
    return (
      CONDENSATION_SPAWN_INTERVAL_MIN_MS +
      this.rng() *
        (CONDENSATION_SPAWN_INTERVAL_MAX_MS -
          CONDENSATION_SPAWN_INTERVAL_MIN_MS)
    )
  }

  private spawnDroplet(): void {
    if (this.regions.length === 0) return
    // Issue #94: 帯は重み付き抽選 (front が最も重い)。
    const chosen = pickCondensationRegion(this.regions, this.rng())
    if (!chosen) return
    // 前面帯を選んだ場合は前面専用の小さいサイズ範囲で抽選する
    // (rng の消費回数は帯によらず同じ)。
    const sizeMinPx =
      chosen.side === 'front'
        ? CONDENSATION_FRONT_SIZE_MIN_PX
        : CONDENSATION_SIZE_MIN_PX
    const sizeMaxPx =
      chosen.side === 'front'
        ? CONDENSATION_FRONT_SIZE_MAX_PX
        : CONDENSATION_SIZE_MAX_PX
    const baseSizePx = sizeMinPx + this.rng() * (sizeMaxPx - sizeMinPx)
    const growthTarget =
      CONDENSATION_GROWTH_MIN +
      this.rng() * (CONDENSATION_GROWTH_MAX - CONDENSATION_GROWTH_MIN)
    const growMs =
      CONDENSATION_GROW_MS_MIN +
      this.rng() * (CONDENSATION_GROW_MS_MAX - CONDENSATION_GROW_MS_MIN)
    // 帯内の相対位置 (0..1)。帯を変えて再試行するときも同じ
    // 相対位置を使い、帯フォールバックでは rng の消費回数は
    // 変わらない (ただし全帯失敗時はスポーン自体をしないため、
    // その先のテクスチャ選択分の rng は消費しない)。
    const fracX = this.rng()
    const fracY = this.rng()
    // 描画範囲 (extent) でも盤面矩形の外側に置くため、滴ごとの
    // 最大半径でスポーン位置を帯の内側へクランプする。中心だけの
    // 余白 (BOARD/WATERLINE_MARGIN) では最大 25.6px 幅の滴が
    // 約 10px 食み出すため、この半径クランプが実効保証になる。
    const maxHalf = condensationMaxHalfExtents(baseSizePx, growthTarget)
    // さらに Issue #92: 描画範囲の全域がビーカー外形シルエットの
    // 内側に収まること。プレート矩形の内側でも、シルエットの外
    // (例: 右壁は盤面換算で数 px しか幅が無く、大きな滴はそもそも
    // 収まらない) には置かない。選んだ帯に収まらなければ他の帯を
    // 順に試し、どの帯にも収まらなければ今回はスポーンしない。
    const candidates = [chosen, ...this.regions.filter(r => r !== chosen)]
    let placed: {
      x: number
      y: number
      side: CondensationRegion['side']
    } | null = null
    for (const region of candidates) {
      // Issue #94: 前面には前面の表示幅上限を超える滴は置かない
      // (前面帯を直接選んだ場合はサイズ抽選の時点で上限内)。
      if (
        region.side === 'front' &&
        baseSizePx * growthTarget >
          CONDENSATION_FRONT_MAX_DISPLAY_PX +
            CONDENSATION_FRONT_DISPLAY_EPSILON_PX
      ) {
        continue
      }
      let x = region.x + fracX * region.width
      let y = region.y + fracY * region.height
      if (region.side === 'left') {
        x = Math.min(x, -maxHalf.halfWidth)
      } else if (region.side === 'right') {
        x = Math.max(x, this.boardWidth + maxHalf.halfWidth)
      } else if (region.side === 'top') {
        y = Math.min(y, -maxHalf.halfHeight)
      }
      const range = silhouetteCentreRangeX(
        this.boardWidth,
        this.boardHeightPx,
        y,
        maxHalf.halfWidth,
        maxHalf.halfHeight
      )
      if (!range) continue
      x = Math.min(range.maxX, Math.max(range.minX, x))
      // シルエット側へ寄せた結果、描画範囲が盤面矩形に入る帯
      // (底の丸みで壁が盤面側へ寄る高さの左右帯など) は使わない。
      // front 帯は盤面矩形の内側そのものが置き場所なので対象外。
      const intersectsBoard =
        region.side !== 'front' &&
        x + maxHalf.halfWidth > 0 &&
        x - maxHalf.halfWidth < this.boardWidth &&
        y + maxHalf.halfHeight > 0 &&
        y - maxHalf.halfHeight < this.boardHeightPx
      if (intersectsBoard) continue
      // Issue #94: 既存滴との非重なり。将来の最大成長まで見込んだ
      // 半径同士で最小間隔が保てなければこの帯は使わない。
      const candidateCircle: CondensationCircle = {
        x,
        y,
        radiusPx: condensationMaxRadiusPx(baseSizePx, growthTarget),
      }
      const blocked = this.droplets.some(
        o =>
          !condensationCirclesClear(candidateCircle, {
            x: o.x,
            y: o.y,
            radiusPx: condensationMaxRadiusPx(o.baseSizePx, o.growthTarget),
          })
      )
      if (blocked) continue
      placed = { x, y, side: region.side }
      break
    }
    if (!placed) return
    const { x, y } = placed
    const tex = pickEffectTexture(getCondensationTextures(), this.rng())
    const sprite = new Sprite(tex ?? undefined)
    sprite.anchor.set(0.5)
    sprite.x = x
    sprite.y = y
    sprite.alpha = 0
    this.addChild(sprite)
    const initialHalf = condensationHalfExtents(baseSizePx, 1)
    this.droplets.push({
      sprite,
      x,
      y,
      baseSizePx,
      growthTarget,
      growMs,
      ageMs: 0,
      phase: 'growing',
      runCheckMs: CONDENSATION_RUN_CHECK_INTERVAL_MS,
      vy: 0,
      runDistancePx: 0,
      fadeMs: 0,
      onFront: placed.side === 'front',
      halfWidthPx: initialHalf.halfWidth,
      halfHeightPx: initialHalf.halfHeight,
    })
  }
}
