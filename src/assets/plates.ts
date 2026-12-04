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
 */
function createFeatherTexture(): Texture | null {
  if (typeof document === 'undefined') return null
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  // 矩形フェザー: 全面不透明から始め、四辺だけを destination-out の
  // 線形グラデーションで削る。放射グラデーションだと楕円の境界が
  // 「ドーム/スポットライトの輪」として見えてしまうため、
  // 写真の矩形に沿った separable なフェードにする。
  ctx.fillStyle = 'rgba(255,255,255,1)'
  ctx.fillRect(0, 0, size, size)
  ctx.globalCompositeOperation = 'destination-out'
  const fade = size * 0.12
  const edges: [number, number, number, number][] = [
    [0, 0, fade, 0], // 左
    [size, 0, size - fade, 0], // 右
    [0, 0, 0, fade], // 上
    [0, size, 0, size - fade], // 下
  ]
  for (const [x0, y0, x1, y1] of edges) {
    const grad = ctx.createLinearGradient(x0, y0, x1, y1)
    grad.addColorStop(0, 'rgba(0,0,0,1)')
    grad.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, size, size)
  }
  return Texture.from(canvas)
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
