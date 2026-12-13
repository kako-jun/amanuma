/**
 * エフェクト用アートワーク (Issue #82)。
 *
 * 消去演出のヒビ・発光・泡と、着水時の水滴しぶきは、ベクター図形の
 * 組み合わせではなく AI 生成の写実アートワーク (スプライト) で描く。
 * kako のプレイバック: 従来のベクター描画は「丸のパターン」に見え、
 * 着水泡が水面より上に上がるのは物理的におかしい、という指摘が起点。
 *
 * 生成・加工方法 (DESIGN.md §4「Effect Artwork」にも記載):
 * - 各アートワークは「純黒背景に明るい被写体だけ」で画像生成する
 *   (画像生成ツールは透過を出力できないため)。
 * - 後処理 (PIL) で輝度を alpha に変換する (黒 → 透明、明部 → 不透明)。
 *   RGB はそのまま保持するので、泡の虹色や水滴の青みも残る。
 * - 内容の bounding box でトリミングし、ヒビ/発光は長辺 160px、
 *   泡/水滴は長辺 96px へ縮小して PNG 化する (全 12 点で約 347 KB)。
 * - 第2期 (アンビエンス) で結露 3 点 (同じパイプライン、≤96px、約 44 KB) と
 *   月明かり光条 4 点 (自作の別プロジェクトの画像を 512×768 に縮小、約 52 KB) を
 *   追加し、全 19 点で約 442 KB。
 *
 * 読み込みは `main.ts` の bootstrap で {@link loadEffectTextures} を
 * `loadPlates()` と並べて await する。プレートと同じく装飾レイヤー:
 * テスト (jsdom) や読み込み失敗時はテクスチャが null のままで、
 * 利用側は「そのアートワーク要素を描かない」だけで動作する
 * (旧ベクター描画へのフォールバックはしない)。
 */
import { Assets, Texture } from 'pixi.js'
import crack1Url from './fx-crack-1.png'
import crack2Url from './fx-crack-2.png'
import crack3Url from './fx-crack-3.png'
import crack4Url from './fx-crack-4.png'
import glow1Url from './fx-glow-1.png'
import glow2Url from './fx-glow-2.png'
import bubble1Url from './fx-bubble-1.png'
import bubble2Url from './fx-bubble-2.png'
import bubble3Url from './fx-bubble-3.png'
import bubble4Url from './fx-bubble-4.png'
import droplet1Url from './fx-droplet-1.png'
import droplet2Url from './fx-droplet-2.png'
import condensation1Url from './fx-condensation-1.png'
import condensation2Url from './fx-condensation-2.png'
import condensation3Url from './fx-condensation-3.png'
import ray1Url from './fx-ray-1.webp'
import ray2Url from './fx-ray-2.webp'
import ray3Url from './fx-ray-3.webp'
import ray4Url from './fx-ray-4.webp'

const CRACK_URLS = [crack1Url, crack2Url, crack3Url, crack4Url]
const GLOW_URLS = [glow1Url, glow2Url]
const BUBBLE_URLS = [bubble1Url, bubble2Url, bubble3Url, bubble4Url]
const DROPLET_URLS = [droplet1Url, droplet2Url]
const CONDENSATION_URLS = [condensation1Url, condensation2Url, condensation3Url]
/**
 * 月明かりの光条 (Issue #82 第2期)。kako 自作の別プロジェクトの
 * 画像 (1024×1536) を 512×768 に縮小して再利用したもの。
 * パラメータ系も同じプロジェクトから移植している
 * (`src/scenes/effects/moonlightParams.ts`)。
 */
const RAY_URLS = [ray1Url, ray2Url, ray3Url, ray4Url]

let crackTextures: (Texture | null)[] = CRACK_URLS.map(() => null)
let glowTextures: (Texture | null)[] = GLOW_URLS.map(() => null)
let bubbleTextures: (Texture | null)[] = BUBBLE_URLS.map(() => null)
let dropletTextures: (Texture | null)[] = DROPLET_URLS.map(() => null)
let condensationTextures: (Texture | null)[] = CONDENSATION_URLS.map(() => null)
let rayTextures: (Texture | null)[] = RAY_URLS.map(() => null)

/**
 * エフェクトアートワーク全点を読み込む。失敗しても例外を投げず、
 * 失敗した点だけ null のままにする (プレートと同じ契約)。
 */
export async function loadEffectTextures(): Promise<void> {
  const loadOrNull = async (url: string): Promise<Texture | null> => {
    // Issue #269: plates.ts と同じ流儀 (失敗時 1 回リトライ +
    // 最終失敗時は対象 URL を console.warn に残す)。null 許容の
    // 契約は維持し、最終失敗時はこの 1 点だけ null に落とす。
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await Assets.load<Texture>(url)
      } catch {
        // リトライへ進む (最終試行の失敗はループ後に warn する)。
      }
    }
    console.warn(`[effects] failed to load texture after retry: ${url}`)
    return null
  }
  const loadAll = (urls: string[]): Promise<(Texture | null)[]> =>
    Promise.all(urls.map(loadOrNull))
  ;[
    crackTextures,
    glowTextures,
    bubbleTextures,
    dropletTextures,
    condensationTextures,
    rayTextures,
  ] = await Promise.all([
    loadAll(CRACK_URLS),
    loadAll(GLOW_URLS),
    loadAll(BUBBLE_URLS),
    loadAll(DROPLET_URLS),
    loadAll(CONDENSATION_URLS),
    loadAll(RAY_URLS),
  ])
}

/** ヒビアートワーク 4 バリアント (未読み込み・失敗は null)。 */
export function getCrackTextures(): readonly (Texture | null)[] {
  return crackTextures
}

/** 発光アートワーク 2 バリアント (未読み込み・失敗は null)。 */
export function getGlowTextures(): readonly (Texture | null)[] {
  return glowTextures
}

/** 泡アートワーク 4 バリアント (未読み込み・失敗は null)。 */
export function getBubbleTextures(): readonly (Texture | null)[] {
  return bubbleTextures
}

/** 水滴アートワーク 2 バリアント (未読み込み・失敗は null)。 */
export function getDropletTextures(): readonly (Texture | null)[] {
  return dropletTextures
}

/** 結露アートワーク 3 バリアント (未読み込み・失敗は null、Issue #82 第2期)。 */
export function getCondensationTextures(): readonly (Texture | null)[] {
  return condensationTextures
}

/** 月明かり光条アートワーク 4 バリアント (別プロジェクトから再利用、未読み込み・失敗は null)。 */
export function getRayTextures(): readonly (Texture | null)[] {
  return rayTextures
}

/**
 * バリアント配列から `r` (0..1) で 1 点を選ぶ純粋関数。
 * 全点 null のときは null を返す (利用側は描画をスキップする)。
 * 非有限の `r` (NaN / ±Infinity) も null を返す: インデックス計算に
 * 流すと NaN インデックスで undefined を返し、戻り値型
 * `Texture | null` の契約を破るため、入口で弾く。
 * 決定的 rng (ghostRand / 注入 rng) から呼ばれる前提で、
 * 「スタンプ感」を消すためのバリアント選択をここに集約する。
 */
export function pickEffectTexture(
  textures: readonly (Texture | null)[],
  r: number
): Texture | null {
  if (!Number.isFinite(r)) return null
  const available = textures.filter((t): t is Texture => t !== null)
  if (available.length === 0) return null
  const idx = Math.min(
    available.length - 1,
    Math.max(0, Math.floor(r * available.length))
  )
  return available[idx]
}
