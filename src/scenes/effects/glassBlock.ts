/**
 * 半透明カラーガラスのブロックテクスチャ (v3 ビジュアル + v4 修正)。
 *
 * kako の指定: 「半透明色付きガラス — 実在する半透明ガラスサイコロの質感」
 * 「数字はエンボス (彫り込み) で、大きく見やすく」。
 *
 * v2 までのブロックは Graphics のベタ塗り角丸矩形 + 白テキスト (20px) で、
 * 不透明なゲルにしか見えなかった。v3 では値ごと (1..7) に Canvas へ
 * 多層レンダリングしたテクスチャを事前生成し、スプライトで表示する:
 *
 *   1. セル内に収まる小さな落影 (隣のマスへはみ出さない)
 *   2. 本体: 色がガラスの中に住む縦グラデーション (上=明るい色水、
 *      下=深い色)。v4 で本当に透ける α (0.52〜0.68) へ下げた
 *   3. 内部の奥行き: 上寄りの内側グロー + 底部の内側シャドウ
 *   4. ベベル: 左上エッジの明るい面取り光と右下エッジの影
 *      (サイコロの角の丸みと厚みを読むための層)
 *   5. 鋭いスペキュラハイライト (左上の小さな楕円 + 点) と斜めの反射筋
 *   6. 底寄りのコースティクス的な光だまり (透過光)
 *   7. 数字: エンボス彫り込み = 本体を深くした色で大きく描き、
 *      下側に光の rim、上側に影の rim をずらして重ねる
 *      (ガラスに彫った溝の上下の壁が光と影を受ける見え方)。
 *      v4 で彫り本体を大幅に濃くした (darken 0.52 α0.96 → 0.74 α1.0)
 *
 * v4 の 3 修正 (kako 指摘):
 *   - 隙間: 本体 44px (占有率 91.7%、隣接隙間 4px) → 46.5px (96.9%、隙間
 *     1.5px)。テクスチャ全面に広がっていた色光のにじみは廃止し、落影も
 *     セル内に収まる量まで絞った (にじみ・影が隙間を再構成しないように)
 *   - 数字: 上記の通り濃色化。透けた本体の上でも読めるよう不透明で描く
 *   - 透過: 本体 α を下げ、背後の水・コースティクス・後ろのブロックが
 *     色付きで透けて見えるようにした。表面層 (ベベル/スペキュラ/rim) は
 *     強さを保ち、「薄い膜」ではなく固体のガラスとして読ませる
 *
 * テクスチャはセル 48px を 4 倍 (192px) で描くスーパーサンプリング。
 * 生成は初回アクセス時の 7 枚のみで、毎フレームのコストはスプライト
 * 表示だけ。Canvas 2D が使えない環境 (jsdom テスト等) では null を返し、
 * 呼び出し側は従来の Graphics 描画にフォールバックする。
 *
 * お邪魔ブロック (Issue #48) は同じ寸法・数字手法のまま、質感だけを
 * 曇りガラスに変えた別バリアントを生成する (GARBAGE_* 定数群を参照)。
 * 通常ブロックの生成手順はお邪魔の追加で一切変えていない。
 */
import { Texture } from 'pixi.js'
import type { BlockValue } from '../../types/GameState'
import {
  BLOCK_COLORS,
  CELL_SIZE,
  GARBAGE_BLOCK_COLOR,
} from '../../constants/colors'

/**
 * 本体グラデーションの α 停止点 (Issue #79)。
 * #77 以前の 0.58 / 0.52 / 0.68 から一段下げ、ブロック外周だけでなく
 * 内部まで透け感を広げた。数字 (darken 0.74・α1.0) と表面層は不変で、
 * 水越しでも数字が潰れないことを before/after キャプチャで確認済み。
 */
export const GLASS_BODY_ALPHA_TOP = 0.5
export const GLASS_BODY_ALPHA_MID = 0.44
export const GLASS_BODY_ALPHA_BOTTOM = 0.6

/**
 * お邪魔ブロックの質感パラメータ (Issue #48)。
 *
 * #159 でお邪魔は色だけグレーに変えたが、生成パイプラインが通常ブロックと
 * 同一だったため「7 色目の灰色サイコロ」にしか見えず、数字も全ブロック中
 * 最もコントラストが低かった。#48 では色に加えて質感でも区別する:
 * お邪魔は同じガラスの世界に落ちた異物 = 曇りガラス (シーグラス)。
 *
 * - 本体 α は 0.9 台まで上げてほぼ不透明にする (光が綺麗に通らない)。
 * - 内側グローとコースティクスの光だまりは描かない (曇りに光だまりは無い)。
 * - 鋭いスペキュラ (楕円 + 点) と斜めの反射筋は描かず、代わりに上部へ
 *   広く柔らかい拡散シーン 1 枚だけを置く。
 * - 本体内部には大きく柔らかい明暗のまだら (モットリング) を固定配置で
 *   入れる。テクスチャは生成してキャッシュするため、乱数は使わず
 *   決定的な配置テーブルで描く。
 * - ベベルは寸法を通常ブロックと同一に保ち、α だけ弱める。
 * - 数字は同じエンボス手法のまま、彫り本体の darken を通常 (0.74) より
 *   ずっと強くして炭色にし、本体 (明るい不透明グレー) とのコントラストを
 *   通常ブロック以上に確保する。
 */
export const GARBAGE_BODY_ALPHA_TOP = 0.93
export const GARBAGE_BODY_ALPHA_MID = 0.9
export const GARBAGE_BODY_ALPHA_BOTTOM = 0.96
/** お邪魔の数字の彫り本体の darken 量 (通常ブロックは 0.74)。 */
export const GARBAGE_DIGIT_DARKEN = 0.88
/** お邪魔の数字エンボス: 光 rim の α (通常ブロックは 0.45)。明るい不透明本体の上でも rim が読めるよう強める。 */
export const GARBAGE_DIGIT_LIGHT_RIM_ALPHA = 0.6
/** お邪魔のベベル光面の α (通常ブロックは 0.95)。 */
export const GARBAGE_BEVEL_LIGHT_ALPHA = 0.45
/** お邪魔のベベル影面の α (通常ブロックは 0.55)。 */
export const GARBAGE_BEVEL_SHADE_ALPHA = 0.3
/** お邪魔の内側 rim の α (通常ブロックは 0.28)。 */
export const GARBAGE_RIM_ALPHA = 0.12
/** お邪魔の拡散シーンのピーク α。 */
export const GARBAGE_SHEEN_ALPHA = 0.2
/** お邪魔のまだら (明) の α。 */
export const GARBAGE_MOTTLE_LIGHT_ALPHA = 0.14
/** お邪魔のまだら (暗) の α。 */
export const GARBAGE_MOTTLE_DARK_ALPHA = 0.12

/**
 * お邪魔本体のまだら配置 (決定的テーブル)。
 * x / y は本体に対する相対位置 (0..1)、r は本体幅に対する半径の比。
 * テクスチャは値ごとに 1 回だけ生成してキャッシュされるため、
 * フレームごとの乱れは元々無いが、再生成でも同一の見た目になるよう
 * 乱数ではなく固定値で持つ。
 */
const GARBAGE_MOTTLE_BLOTCHES: ReadonlyArray<{
  x: number
  y: number
  r: number
  light: boolean
}> = [
  { x: 0.3, y: 0.26, r: 0.44, light: true },
  { x: 0.74, y: 0.36, r: 0.38, light: false },
  { x: 0.44, y: 0.66, r: 0.5, light: true },
  { x: 0.82, y: 0.8, r: 0.32, light: false },
  { x: 0.16, y: 0.86, r: 0.3, light: true },
  { x: 0.62, y: 0.92, r: 0.36, light: false },
]

/** テクスチャ 1 枚が表す論理サイズ (= 1 セル分, px)。 */
export const GLASS_TEXTURE_LOGICAL_SIZE = CELL_SIZE
/** スーパーサンプリング倍率。 */
const SS = 4
/** 数字のフォントサイズ (論理 px)。v2 までの 20px から 28px へ拡大。 */
export const GLASS_DIGIT_FONT_PX = 28
/** v2 までの数字フォントサイズ (レポート比較用)。 */
export const LEGACY_DIGIT_FONT_PX = 20

const cache = new Map<BlockValue, Texture | null>()
/** お邪魔 (灰色) テクスチャのキャッシュ (Issue #159)。値ごとに数字が違うため値キー。 */
const garbageCache = new Map<BlockValue, Texture | null>()

/** 0xRRGGBB を [r, g, b] (0..255) に分解する。 */
function rgb(color: number): [number, number, number] {
  return [(color >> 16) & 0xff, (color >> 8) & 0xff, color & 0xff]
}

/** 色を白へ寄せる (amount 0..1)。 */
function lighten(color: number, amount: number): [number, number, number] {
  const [r, g, b] = rgb(color)
  return [
    Math.round(r + (255 - r) * amount),
    Math.round(g + (255 - g) * amount),
    Math.round(b + (255 - b) * amount),
  ]
}

/** 色を黒へ寄せる (amount 0..1)。 */
function darken(color: number, amount: number): [number, number, number] {
  const [r, g, b] = rgb(color)
  return [
    Math.round(r * (1 - amount)),
    Math.round(g * (1 - amount)),
    Math.round(b * (1 - amount)),
  ]
}

function rgba(c: [number, number, number], a: number): string {
  return `rgba(${c[0]},${c[1]},${c[2]},${a})`
}

/** 角丸矩形パスを作る (現在のパスに追加するだけ)。 */
function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.arcTo(x + w, y, x + w, y + r, r)
  ctx.lineTo(x + w, y + h - r)
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r)
  ctx.lineTo(x + r, y + h)
  ctx.arcTo(x, y + h, x, y + h - r, r)
  ctx.lineTo(x, y + r)
  ctx.arcTo(x, y, x + r, y, r)
  ctx.closePath()
}

/**
 * 値 `value` のガラスブロックテクスチャを生成する。
 * Canvas が使えない環境では null。
 *
 * `color` は本体ティント (Issue #159): 通常ブロックは値ごとの色、
 * お邪魔は一律グレー (`GARBAGE_BLOCK_COLOR`) を渡す。
 *
 * `garbage` のときは色だけでなく質感も変える (Issue #48): 本体は
 * ほぼ不透明な曇りガラス (GARBAGE_* 定数群) になり、内側グロー /
 * コースティクス / 鋭いスペキュラ / 反射筋を描かず、代わりに
 * まだらと拡散シーンを描く。本体の寸法 (pad / body / radius) と
 * エンボス数字の手法は通常ブロックと同一で、数字の彫りだけを
 * 強めてコントラストを上げる。通常ブロック側の描画手順・順序は
 * `garbage = false` のとき従来と完全に同一に保つ。
 */
function createGlassBlockTexture(
  value: BlockValue,
  color: number = BLOCK_COLORS[value],
  garbage: boolean = false
): Texture | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  const size = GLASS_TEXTURE_LOGICAL_SIZE * SS
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  // 本体: セル内の余白 0.75px (論理) を除いた 46.5px 四方 (占有率 96.9%、
  // 隣接ブロックとの隙間は 1.5px)。v3 は 44px (91.7%、隙間 4px) で
  // 「離れ過ぎ」と指摘されたため詰めた。角はサイコロらしく丸める (論理 8px)。
  const pad = 0.75 * SS
  const body = size - pad * 2
  const radius = 8 * SS
  const cx = size / 2
  const cy = size / 2

  // --- 1. 落影 (セル内に収まる量だけ) ----------------------------------
  // v3 にあった「テクスチャ全面への色光のにじみ」は、隙間部分を色で
  // 埋めてブロック同士を視覚的に離していたため v4 で廃止した。
  // 落影も blur / offset を絞り、本体のすぐ下だけに薄く落とす。
  ctx.save()
  ctx.shadowColor = 'rgba(2,6,16,0.5)'
  ctx.shadowBlur = 1.5 * SS
  ctx.shadowOffsetY = 1.2 * SS
  roundRectPath(ctx, pad, pad, body, body, radius)
  ctx.fillStyle = 'rgba(4,8,20,0.38)'
  ctx.fill()
  ctx.restore()

  // --- 2. 本体: 色が中に住む半透明グラデーション ----------------------
  // v4: α を 0.94/0.92/0.96 → 0.58/0.52/0.68 へ、#79 で 0.50/0.44/0.60 へ
  // さらに一段下げた (GLASS_BODY_ALPHA_*)。本体の向こうの水・
  // コースティクス・後ろのブロックが色付いて透ける。下ほど α と色を
  // 深くして、ガラスの「重さ」と数字の台座になる暗さを残す。
  const bodyGrad = ctx.createLinearGradient(0, pad, 0, pad + body)
  if (garbage) {
    // お邪魔: ほぼ不透明な曇りガラスの本体 (Issue #48)。
    bodyGrad.addColorStop(0, rgba(lighten(color, 0.3), GARBAGE_BODY_ALPHA_TOP))
    bodyGrad.addColorStop(
      0.45,
      rgba(darken(color, 0.02), GARBAGE_BODY_ALPHA_MID)
    )
    bodyGrad.addColorStop(
      1,
      rgba(darken(color, 0.42), GARBAGE_BODY_ALPHA_BOTTOM)
    )
  } else {
    bodyGrad.addColorStop(0, rgba(lighten(color, 0.3), GLASS_BODY_ALPHA_TOP))
    bodyGrad.addColorStop(0.45, rgba(darken(color, 0.02), GLASS_BODY_ALPHA_MID))
    bodyGrad.addColorStop(1, rgba(darken(color, 0.42), GLASS_BODY_ALPHA_BOTTOM))
  }
  roundRectPath(ctx, pad, pad, body, body, radius)
  ctx.fillStyle = bodyGrad
  ctx.fill()

  // 本体内部だけに効かせる層はクリップしてから描く。
  ctx.save()
  roundRectPath(ctx, pad, pad, body, body, radius)
  ctx.clip()

  if (garbage) {
    // --- お邪魔の内部: 曇りのまだら + 拡散シーン (Issue #48) -----------
    // 大きく柔らかい明暗のまだらを固定配置で重ね、曇りガラスのムラを
    // 作る。光が綺麗に通らない質感なので、内側グローとコースティクスの
    // 光だまりは描かない。
    for (const blotch of GARBAGE_MOTTLE_BLOTCHES) {
      const bx = pad + body * blotch.x
      const by = pad + body * blotch.y
      const mottle = ctx.createRadialGradient(
        bx,
        by,
        0,
        bx,
        by,
        body * blotch.r
      )
      const mottleColor = blotch.light
        ? lighten(color, 0.55)
        : darken(color, 0.35)
      mottle.addColorStop(
        0,
        rgba(
          mottleColor,
          blotch.light ? GARBAGE_MOTTLE_LIGHT_ALPHA : GARBAGE_MOTTLE_DARK_ALPHA
        )
      )
      mottle.addColorStop(1, rgba(mottleColor, 0))
      ctx.fillStyle = mottle
      ctx.fillRect(pad, pad, body, body)
    }
    // 底部の沈みは通常ブロックより弱く残す (曇りでも厚みの読みは要る)。
    const garbageBottomShade = ctx.createLinearGradient(
      0,
      pad + body * 0.55,
      0,
      pad + body
    )
    garbageBottomShade.addColorStop(0, rgba(darken(color, 0.55), 0))
    garbageBottomShade.addColorStop(1, rgba(darken(color, 0.55), 0.22))
    ctx.fillStyle = garbageBottomShade
    ctx.fillRect(pad, pad, body, body)
    // 広く柔らかい拡散シーン (上面)。鋭いスペキュラ楕円・点と斜めの
    // 反射筋の代わりに、これ 1 枚だけで「曇った表面に光が当たる」
    // ことを伝える。
    const sheen = ctx.createRadialGradient(
      cx,
      pad + body * 0.1,
      body * 0.05,
      cx,
      pad + body * 0.1,
      body * 0.8
    )
    sheen.addColorStop(0, `rgba(255,255,255,${GARBAGE_SHEEN_ALPHA})`)
    sheen.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = sheen
    ctx.fillRect(pad, pad, body, body)
  } else {
    // --- 3. 内部の奥行き -------------------------------------------------
    // 上寄りの内側グロー (光が入ってくる側が明るい)。
    const innerGlow = ctx.createRadialGradient(
      cx,
      pad + body * 0.3,
      body * 0.05,
      cx,
      pad + body * 0.3,
      body * 0.85
    )
    innerGlow.addColorStop(0, rgba(lighten(color, 0.6), 0.3))
    innerGlow.addColorStop(0.55, rgba(lighten(color, 0.4), 0.08))
    innerGlow.addColorStop(1, rgba(lighten(color, 0.4), 0))
    ctx.fillStyle = innerGlow
    ctx.fillRect(pad, pad, body, body)
    // 底部の内側シャドウ (厚みのあるガラスの下側が沈む)。
    const bottomShade = ctx.createLinearGradient(
      0,
      pad + body * 0.55,
      0,
      pad + body
    )
    bottomShade.addColorStop(0, rgba(darken(color, 0.55), 0))
    bottomShade.addColorStop(1, rgba(darken(color, 0.55), 0.44))
    ctx.fillStyle = bottomShade
    ctx.fillRect(pad, pad, body, body)
    // 左側の内側シャドウ (側面の厚み)。
    const sideShade = ctx.createLinearGradient(
      pad + body * 0.7,
      0,
      pad + body,
      0
    )
    sideShade.addColorStop(0, rgba(darken(color, 0.5), 0))
    sideShade.addColorStop(1, rgba(darken(color, 0.5), 0.28))
    ctx.fillStyle = sideShade
    ctx.fillRect(pad, pad, body, body)

    // --- 6. 透過光のコースティクス的な光だまり (底寄り) -----------------
    const caustic = ctx.createRadialGradient(
      cx + body * 0.12,
      pad + body * 0.78,
      body * 0.02,
      cx + body * 0.12,
      pad + body * 0.78,
      body * 0.42
    )
    caustic.addColorStop(0, rgba(lighten(color, 0.75), 0.34))
    caustic.addColorStop(1, rgba(lighten(color, 0.75), 0))
    ctx.fillStyle = caustic
    ctx.fillRect(pad, pad, body, body)

    // --- 霜状の上面反射 (薄い白のヴェール) -------------------------------
    const veil = ctx.createLinearGradient(0, pad, 0, pad + body * 0.5)
    veil.addColorStop(0, 'rgba(255,255,255,0.13)')
    veil.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = veil
    ctx.fillRect(pad, pad, body, body)

    // --- 5. スペキュラハイライト ------------------------------------------
    // 左上の楕円グロー (柔らかい反射)。
    ctx.save()
    ctx.translate(pad + body * 0.28, pad + body * 0.2)
    ctx.rotate(-0.45)
    const spec = ctx.createRadialGradient(0, 0, 0, 0, 0, body * 0.2)
    spec.addColorStop(0, 'rgba(255,255,255,0.85)')
    spec.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = spec
    ctx.beginPath()
    ctx.ellipse(0, 0, body * 0.2, body * 0.1, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
    // 鋭い小さなハイライト点 (ガラスのツヤの芯)。
    ctx.save()
    ctx.translate(pad + body * 0.24, pad + body * 0.17)
    ctx.rotate(-0.45)
    const dot = ctx.createRadialGradient(0, 0, 0, 0, 0, body * 0.07)
    dot.addColorStop(0, 'rgba(255,255,255,0.98)')
    dot.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = dot
    ctx.beginPath()
    ctx.ellipse(0, 0, body * 0.07, body * 0.035, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
    // 斜めの反射筋 (ガラス面を斜めに走る光)。
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(-0.6)
    const streak = ctx.createLinearGradient(-body * 0.5, 0, body * 0.5, 0)
    streak.addColorStop(0, 'rgba(255,255,255,0)')
    streak.addColorStop(0.5, 'rgba(255,255,255,0.10)')
    streak.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = streak
    ctx.fillRect(-body * 0.5, -body * 0.34, body, body * 0.16)
    ctx.restore()
  }

  ctx.restore() // クリップ解除

  // --- 4. ベベル (面取りの光と影) ---------------------------------------
  // 左上: 光を受ける面取り。対角グラデーションのストロークで
  // 上辺・左辺だけが明るく、右下へ消えるようにする。
  const bevelInset = 0.9 * SS
  const bevelGrad = ctx.createLinearGradient(pad, pad, pad + body, pad + body)
  // お邪魔はベベルの寸法は同一のまま α だけ弱める (Issue #48)。
  bevelGrad.addColorStop(
    0,
    garbage
      ? `rgba(255,255,255,${GARBAGE_BEVEL_LIGHT_ALPHA})`
      : 'rgba(255,255,255,0.95)'
  )
  bevelGrad.addColorStop(0.45, 'rgba(255,255,255,0.12)')
  bevelGrad.addColorStop(0.6, 'rgba(255,255,255,0)')
  bevelGrad.addColorStop(1, 'rgba(255,255,255,0)')
  roundRectPath(
    ctx,
    pad + bevelInset,
    pad + bevelInset,
    body - bevelInset * 2,
    body - bevelInset * 2,
    radius - bevelInset
  )
  ctx.strokeStyle = bevelGrad
  ctx.lineWidth = 1.8 * SS
  ctx.stroke()
  // 右下: 影になる面取り。
  const bevelShadeGrad = ctx.createLinearGradient(
    pad,
    pad,
    pad + body,
    pad + body
  )
  bevelShadeGrad.addColorStop(0, 'rgba(0,0,0,0)')
  bevelShadeGrad.addColorStop(0.55, 'rgba(0,0,0,0)')
  bevelShadeGrad.addColorStop(
    1,
    garbage ? `rgba(6,4,18,${GARBAGE_BEVEL_SHADE_ALPHA})` : 'rgba(6,4,18,0.55)'
  )
  roundRectPath(
    ctx,
    pad + bevelInset,
    pad + bevelInset,
    body - bevelInset * 2,
    body - bevelInset * 2,
    radius - bevelInset
  )
  ctx.strokeStyle = bevelShadeGrad
  ctx.lineWidth = 1.8 * SS
  ctx.stroke()
  // 内側のフレネル rim (ガラスの縁が光を拾う細い輪)。
  const rimInset = 3 * SS
  roundRectPath(
    ctx,
    pad + rimInset,
    pad + rimInset,
    body - rimInset * 2,
    body - rimInset * 2,
    radius - rimInset
  )
  ctx.strokeStyle = garbage
    ? `rgba(255,255,255,${GARBAGE_RIM_ALPHA})`
    : 'rgba(255,255,255,0.28)'
  ctx.lineWidth = 1.2 * SS
  ctx.stroke()

  // --- 7. 数字 (エンボス彫り込み・大型化) --------------------------------
  // 彫った溝は、下側の壁が光を受けて明るく、上側の壁が影になる。
  // その 2 つの rim をずらして重ね、中央に深色の彫り本体を置く。
  const fontPx = GLASS_DIGIT_FONT_PX * SS
  ctx.font = `800 ${fontPx}px Inter, system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const digit = String(value)
  const emboss = 1.3 * SS
  const dy = cy + 1 * SS // 光学的な中央寄せ
  // 光の rim (下)。v4 では本体が透ける分、rim が強すぎると数字が
  // 白っぽく浮いて見えるため少し弱める。お邪魔は本体が明るい不透明
  // グレーなので、逆に rim を強めて彫りの縁を読ませる (Issue #48)。
  ctx.fillStyle = garbage
    ? `rgba(255,255,255,${GARBAGE_DIGIT_LIGHT_RIM_ALPHA})`
    : 'rgba(255,255,255,0.45)'
  ctx.fillText(digit, cx, dy + emboss)
  // 影の rim (上)。溝の影を強めて彫りの輪郭を締める。
  ctx.fillStyle = 'rgba(6,2,16,0.85)'
  ctx.fillText(digit, cx, dy - emboss)
  // 彫り本体: v3 の darken 0.52 / α0.96 では淡く「もっと濃くていい」と
  // 指摘されたため、darken 0.74 / α1.0 (不透明) へ。透けた本体の上や
  // 明るいコースティクスの上でも即読できる濃さにする。
  // お邪魔は #159 時点でこの 0.74 が全ブロック中最低コントラストだった
  // ため、darken を 0.88 まで強めて炭色にし、明るい不透明本体との
  // コントラストを通常ブロック以上にする (Issue #48)。
  ctx.fillStyle = rgba(
    darken(color, garbage ? GARBAGE_DIGIT_DARKEN : 0.74),
    1.0
  )
  ctx.fillText(digit, cx, dy)

  const texture = Texture.from(canvas)
  texture.source.scaleMode = 'linear'
  return texture
}

/**
 * 値ごとのガラスブロックテクスチャ (遅延生成・キャッシュ)。
 * Canvas が使えない環境では null を返し続ける。
 */
export function getGlassBlockTexture(value: BlockValue): Texture | null {
  const cached = cache.get(value)
  if (cached !== undefined) return cached
  const texture = createGlassBlockTexture(value)
  cache.set(value, texture)
  return texture
}

/**
 * お邪魔ブロックのガラスブロックテクスチャ (Issue #159 / #48)。
 * 値によらずグレー (`GARBAGE_BLOCK_COLOR`) のティントで、数字だけが
 * 値ごとに変わる。#48 以降は色だけでなく質感も通常ブロックと異なる:
 * ほぼ不透明な曇りガラス (シーグラス) として生成する。
 * Canvas が使えない環境では null を返し続ける。
 */
export function getGarbageGlassBlockTexture(value: BlockValue): Texture | null {
  const cached = garbageCache.get(value)
  if (cached !== undefined) return cached
  const texture = createGlassBlockTexture(value, GARBAGE_BLOCK_COLOR, true)
  garbageCache.set(value, texture)
  return texture
}

/** テスト用: 全値のテクスチャが生成可能かどうか。 */
export function glassBlocksAvailable(): boolean {
  return getGlassBlockTexture(1) !== null
}
