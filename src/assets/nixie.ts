/**
 * ニキシー管スコア表示のアートワーク (Issue #109)。
 *
 * スコア表示 (合計点・差分・経過時間) は、ベクター描画やフォントでは
 * なく、生成した写実アートワーク (ガラス管の中のオレンジ色フィラメント
 * 数字) のスプライト合成で描く。数字が「アートワークのスプライト」で
 * あることが、Inter 以外のフォントを使わない (DESIGN.md §7) ことと
 * 両立する理由である。
 *
 * 生成・加工方法 (DESIGN.md §4「Effect Artwork」と同じパイプライン):
 * - 数字 0-9 は管 10 本の横一列、記号 (+ / :) は管 2 本を「純黒背景に
 *   明るい被写体だけ」で画像生成し、`tools/make-nixie-assets.py` で
 *   輝度を alpha に変換 (黒 → 透明、明部 → 不透明、RGB は保持) して
 *   管ごとに切り分け、全グリフを 96×144 の共通キャンバスへ揃えた。
 * - 台座 (真鍮天板 + ウォールナット) は不透明な家具なので輝度→alpha は
 *   使わず、内容の bounding box で切り取り矩形フェザーマスクで縁を
 *   溶かした 512×89 の PNG。
 * - 全 13 点で約 313 KB (数字 10 点 ≈18-20 KB、記号 2 点 ≈28-31 KB、
 *   台座 ≈63 KB)。
 *
 * 読み込みは `main.ts` の bootstrap で {@link loadNixieTextures} を
 * `loadPlates()` / `loadEffectTextures()` と並べて await する。プレート・
 * エフェクトと同じく装飾レイヤー: テスト (jsdom) や読み込み失敗時は
 * テクスチャが null のままで、表示コンポーネント側が plain text
 * (Inter) 表示へフォールバックするため、ゲームは壊れない。
 */
import { Assets, Texture } from 'pixi.js'
import digit0Url from './nixie-digit-0.png'
import digit1Url from './nixie-digit-1.png'
import digit2Url from './nixie-digit-2.png'
import digit3Url from './nixie-digit-3.png'
import digit4Url from './nixie-digit-4.png'
import digit5Url from './nixie-digit-5.png'
import digit6Url from './nixie-digit-6.png'
import digit7Url from './nixie-digit-7.png'
import digit8Url from './nixie-digit-8.png'
import digit9Url from './nixie-digit-9.png'
import plusUrl from './nixie-plus.png'
import colonUrl from './nixie-colon.png'
import baseUrl from './nixie-base.png'

const DIGIT_URLS = [
  digit0Url,
  digit1Url,
  digit2Url,
  digit3Url,
  digit4Url,
  digit5Url,
  digit6Url,
  digit7Url,
  digit8Url,
  digit9Url,
]

let digitTextures: (Texture | null)[] = DIGIT_URLS.map(() => null)
let plusTexture: Texture | null = null
let colonTexture: Texture | null = null
let baseTexture: Texture | null = null

/**
 * ニキシー管アートワーク全点を読み込む。失敗しても例外を投げず、
 * 失敗した点だけ null のままにする (プレート・エフェクトと同じ契約)。
 */
export async function loadNixieTextures(): Promise<void> {
  const loadOrNull = async (url: string): Promise<Texture | null> => {
    try {
      return await Assets.load<Texture>(url)
    } catch {
      // アートワークは装飾。この 1 点だけ null に落とす。
      return null
    }
  }
  const [digits, plus, colon, base] = await Promise.all([
    Promise.all(DIGIT_URLS.map(loadOrNull)),
    loadOrNull(plusUrl),
    loadOrNull(colonUrl),
    loadOrNull(baseUrl),
  ])
  digitTextures = digits
  plusTexture = plus
  colonTexture = colon
  baseTexture = base
}

/** 数字グリフ 10 点 (添字 = 数字、未読み込み・失敗は null)。 */
export function getNixieDigitTextures(): readonly (Texture | null)[] {
  return digitTextures
}

/** `+` グリフ (差分表示用、未読み込み・失敗は null)。 */
export function getNixiePlusTexture(): Texture | null {
  return plusTexture
}

/** `:` グリフ (経過時間用、未読み込み・失敗は null)。 */
export function getNixieColonTexture(): Texture | null {
  return colonTexture
}

/** 台座写真 (未読み込み・失敗は null)。 */
export function getNixieBaseTexture(): Texture | null {
  return baseTexture
}
