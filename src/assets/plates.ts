/**
 * 写実プレート画像 (v2 ビジュアル)。
 *
 * v1 の「Graphics の矩形・グラデーションの組み合わせで水と光を描く」方式が
 * kako に却下されたため、背景・ビーカー・水の質感は AI 生成の写実画像
 * (プレート) が担い、コード描画はその上に乗る単純図形と動きだけに絞る。
 *
 * - `env-room.jpg`: 夜の実験室/水槽部屋の環境写真 (ステージ全体の背後)。
 *   真っ黒な虚空ではなく、水槽の光・棚の瓶・雨の窓といった「場所」が読める。
 * - `beaker.jpg`: 水の入ったガラスビーカーの正面写真。
 *   盤面 (水の内側領域) と位置合わせするための内側矩形を
 *   {@link BEAKER_INNER} に実測値で持つ。
 * - `caustics.jpg`: コースティクス (水底の光の網目) のタイリングテクスチャ。
 *   プレートの上に薄く add 合成してゆっくり流す。
 *
 * 読み込みは `main.ts` の bootstrap で {@link loadPlates} を await する。
 * テスト (jsdom) や読み込み失敗時はテクスチャが null のままで、
 * 各シーンはプレート無しでも従来通り動作する (装飾レイヤー扱い)。
 */
import { Assets, Texture } from 'pixi.js'
import beakerUrl from './beaker.jpg'
import causticsUrl from './caustics.jpg'
import envUrl from './env-room.jpg'

/**
 * ビーカー写真 (504×1064) の中で「水の内側」が占める矩形 (0..1 の比率)。
 *
 * 生成画像を実測して決めた値:
 * - 左右: ガラス内壁の内側 (水面の幅)
 * - 上: 水面ライン
 * - 下: 水の底 (ガラス底の内側)
 *
 * 盤面矩形 (boardWidth × boardHeight) がこの矩形に一致するよう
 * スプライトのスケールと位置を逆算する。
 */
export const BEAKER_INNER = {
  // beaker.jpg は生成画像を左右 14%..86% に切り出したもの。
  // 水域の比率は切り出し後の座標系で実測し直した値。
  left: 0.128,
  top: 0.134,
  right: 0.9,
  bottom: 0.918,
} as const

/**
 * 水域だけを透かすときのマスク alpha (Issue #77)。
 *
 * ビーカーは透明なガラスなので、水部分も背後の環境プレートが
 * わずかに透けて見える方が自然。フェザーマスクの水域
 * ({@link BEAKER_INNER}) 内側だけ alpha をこの値まで下げ、
 * 写真の水が (1 - WATER_MASK_ALPHA) の割合で背後と混ざる。
 * 0.85 は before/after キャプチャ比較で選んだ値: 背後の棚・瓶が
 * 輪郭としてわずかに読める一方、水の青とコースティクスが
 * 支配的なまま保たれ、水中ブロックの数字の可読性も落ちない。
 */
export const WATER_MASK_ALPHA = 0.85

/**
 * フェザーマスクのキャンバス寸法。写真 (504×1064) のアスペクトに
 * 近い縦長にし、マスク 1px が画面上でほぼ正方形になるようにする
 * (正方形 256×256 だと縦に 2 倍へ伸ばされ、水域境界のぼかしが
 * 縦方向だけ粗く・広くなってしまう)。
 */
const FEATHER_MASK_WIDTH = 256
const FEATHER_MASK_HEIGHT = 512

/**
 * 水域境界のぼかし幅 [マスク px]。水面ライン・内壁・底の縁で
 * alpha が段差にならないよう、この幅で smoothstep 遷移させる。
 * マスク px は画面上でほぼ正方形なので全辺で同じ見た目の幅になる。
 */
export const WATER_MASK_EDGE_BLUR_PX = 8

/**
 * UV 座標 (0..1) に対する水域 alpha 係数 (1 = そのまま不透明、
 * {@link WATER_MASK_ALPHA} = 水域の内側)。
 *
 * BEAKER_INNER の内側で WATER_MASK_ALPHA まで下がり、矩形の縁を中心に
 * {@link WATER_MASK_EDGE_BLUR_PX} 幅の帯 (±blur/2、縁の内側と外側に
 * 半分ずつ) で smoothstep 遷移する。
 * Canvas に依存しない純粋関数 (マスク生成とテストが共有する)。
 */
export function waterMaskAlphaFactor(u: number, v: number): number {
  const blurU = WATER_MASK_EDGE_BLUR_PX / FEATHER_MASK_WIDTH
  const blurV = WATER_MASK_EDGE_BLUR_PX / FEATHER_MASK_HEIGHT
  // 矩形の内側への距離 (UV)。負なら矩形の外。
  const inside = Math.min(
    (u - BEAKER_INNER.left) / blurU,
    (BEAKER_INNER.right - u) / blurU,
    (v - BEAKER_INNER.top) / blurV,
    (BEAKER_INNER.bottom - v) / blurV
  )
  // inside: -0.5 (帯の外端) .. 0.5 (帯の内端) を 0..1 に正規化して smoothstep。
  const t = Math.min(1, Math.max(0, inside + 0.5))
  const s = t * t * (3 - 2 * t)
  return 1 - (1 - WATER_MASK_ALPHA) * s
}

let beakerTexture: Texture | null = null
let envTexture: Texture | null = null
let causticsTexture: Texture | null = null
let featherTexture: Texture | null = null

/**
 * 写真プレートの縁を溶かすためのフェザーマスク (矩形フェザー)。
 *
 * 生成写真は矩形なので、そのまま重ねると「写真の四角」が環境写真との
 * 境界に出てしまう。中心が不透明・周縁が透明になるテクスチャを
 * alpha マスクとして使うことで、プレートが場面に溶け込む。
 * コード生成 (Canvas) のため追加アセットは増えない。
 *
 * 同じマスクで水域の透け (Issue #77) も担う: 水域の内側だけ
 * alpha を {@link WATER_MASK_ALPHA} まで下げ、背後の環境プレートが
 * わずかに透けるようにする (係数は {@link waterMaskAlphaFactor})。
 *
 * 装飾機能のため、生成中の例外 (getImageData のセキュリティ例外等) は
 * 全て null に落とす ({@link loadPlates} が例外を投げない契約を守る)。
 */
function createFeatherTexture(): Texture | null {
  try {
    if (typeof document === 'undefined') return null
    const width = FEATHER_MASK_WIDTH
    const height = FEATHER_MASK_HEIGHT
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    // 矩形フェザー: 全面不透明から始め、四辺だけを destination-out の
    // 線形グラデーションで削る。放射グラデーションだと楕円の境界が
    // 「ドーム/スポットライトの輪」として見えてしまうため、
    // 写真の矩形に沿った separable なフェードにする。
    // 外周フェザーは従来通り各辺とも寸法の 12%。
    ctx.fillStyle = 'rgba(255,255,255,1)'
    ctx.fillRect(0, 0, width, height)
    ctx.globalCompositeOperation = 'destination-out'
    const fadeX = width * 0.12
    const fadeY = height * 0.12
    const edges: [number, number, number, number][] = [
      [0, 0, fadeX, 0], // 左
      [width, 0, width - fadeX, 0], // 右
      [0, 0, 0, fadeY], // 上
      [0, height, 0, height - fadeY], // 下
    ]
    for (const [x0, y0, x1, y1] of edges) {
      const grad = ctx.createLinearGradient(x0, y0, x1, y1)
      grad.addColorStop(0, 'rgba(0,0,0,1)')
      grad.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, width, height)
    }
    // 水域の透け (Issue #77): 外周フェザーを掛けた後の alpha に、
    // 水域内だけ WATER_MASK_ALPHA まで下がる係数を画素ごとに乗算する。
    // グラデーションの重ね描きでは矩形内側だけを均一に下げることが
    // できないため、ImageData で直接計算する (係数は純粋関数に委譲)。
    ctx.globalCompositeOperation = 'source-over'
    const image = ctx.getImageData(0, 0, width, height)
    const data = image.data
    for (let y = 0; y < height; y++) {
      const v = (y + 0.5) / height
      for (let x = 0; x < width; x++) {
        const u = (x + 0.5) / width
        const factor = waterMaskAlphaFactor(u, v)
        if (factor >= 1) continue
        const i = (y * width + x) * 4 + 3
        data[i] = Math.round(data[i] * factor)
      }
    }
    ctx.putImageData(image, 0, 0)
    return Texture.from(canvas)
  } catch {
    // マスク生成は装飾。getImageData 等の例外でも null に落とす。
    return null
  }
}

/**
 * プレート 3 点を読み込む。失敗しても例外を投げず null のままにする。
 *
 * 読み込みはアセット単位で独立させる (Issue #64 should#2): 1 点の
 * 失敗で全プレートが落ちると、残りの写真まで失われて背景が丸ごと
 * フォールバックしてしまう。各 getter の利用側は元々 null を許容する
 * 設計なので、成功したものだけを生かす。
 */
export async function loadPlates(): Promise<void> {
  const loadOrNull = async (url: string): Promise<Texture | null> => {
    try {
      return await Assets.load<Texture>(url)
    } catch {
      // プレートは装飾。この 1 点だけ null に落とす。
      return null
    }
  }
  const [beaker, env, caustics] = await Promise.all([
    loadOrNull(beakerUrl),
    loadOrNull(envUrl),
    loadOrNull(causticsUrl),
  ])
  beakerTexture = beaker
  envTexture = env
  causticsTexture = caustics
  if (causticsTexture) {
    // コースティクスは TilingSprite で流すため繰り返しを許可する。
    causticsTexture.source.wrapMode = 'repeat'
  }
  // フェザーマスクはコード生成 (Canvas) で画像読み込みとは独立。
  featherTexture = createFeatherTexture()
}

export function getBeakerTexture(): Texture | null {
  return beakerTexture
}

export function getEnvTexture(): Texture | null {
  return envTexture
}

export function getCausticsTexture(): Texture | null {
  return causticsTexture
}

export function getFeatherTexture(): Texture | null {
  return featherTexture
}
