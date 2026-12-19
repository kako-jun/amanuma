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
 * - 数字 0-9 は管 10 本の横一列を「純黒背景に明るい被写体だけ」で
 *   画像生成し、`tools/make-nixie-assets.py` で輝度を alpha に変換
 *   (黒 → 透明、明部 → 不透明、RGB は保持) して管ごとに切り分け、
 *   全グリフを 96×144 の共通キャンバスへ揃えた。
 * - グリフ 12 点は Issue #188 で読みやすさ優先の新原画 (太く明るい
 *   フィラメント数字、管内のメッシュは極薄) へ作り替えた。再生成は
 *   スクリプトの v2 モード
 *   (`tools/make-nixie-assets.py v2 DIGITS_RAW SYMBOLS_RAW OUT_DIR`)。
 *   記号の原画は管 11 本の横一列 (数字 0-8 + 3 点ドットの管 + '+' の
 *   管) で、'+' は最後の管から取り、':' は 3 点ドットの管の中央ドット
 *   を純粋な黒 (0, 0, 0) で塗り潰して消し 2 点にしたもの。
 * - 台座は無い (Issue #241): かつて真鍮天板 + ウォールナットの台座
 *   写真を敷いていたが、ユーザーの指示
 *   「ニキシー管の木の台みたいな土台はいらない」で撤去し、グリフが
 *   背景の上に直接光る表示にした。アセットはグリフだけである。
 * - グリフはフィラメントのみ (Issue #250): 生成器の最終段
 *   (`refine_glyph` / refine モード) で管ガラス由来の薄い alpha を
 *   落とし、フィラメントの形に沿った黒い影を焼き込んである。
 *   パラメータと実測は DESIGN.md の Issue #250 の項を参照。
 * - 文字 5 点 (C / H / A / I / N、Issue #330) は連鎖ポップアップの
 *   ラベル「CHAIN」用。数字と同じ原画様式 (管 5 本の横一列、純黒
 *   背景に太く明るいフィラメント) を生成し、生成器の letters
 *   モード (`tools/make-nixie-assets.py letters LETTERS_RAW OUT_DIR`)
 *   で数字と同一の後処理 (輝度→alpha、96×144 統一キャンバス、
 *   一様ズーム、Issue #250 最終段) を通したもの。文字 I の細い芯は
 *   数字「1」と同じく細グリフ拡幅の対象 (根拠は生成器 docstring)。
 * - 全 18 点で合計 217,224 B (約 212 KiB、1 点あたり 1,885–26,131 B)。
 *
 * 読み込みは `main.ts` の bootstrap で {@link loadNixieTextures} を
 * `loadPlates()` / `loadEffectTextures()` と並べて await する。プレート・
 * エフェクトと同じく装飾レイヤー: テスト (jsdom) や読み込み失敗時は
 * テクスチャが null のままで、表示コンポーネント側が plain text
 * (Inter) 表示へフォールバックするため、ゲームは壊れない。
 *
 * 縮小サンプリング (Issue #358): 読み込んだ全点で
 * `source.autoGenerateMipmaps` を有効にする。小さい行では原画が
 * 6.5〜8 倍に縮小され、ミップマップ無しでは細いフィラメントが
 * 点状に欠落して潰れて見えたための適正化であり、原画は変えない。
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
import dotUrl from './nixie-dot.png'
import letterCUrl from './nixie-letter-c.png'
import letterHUrl from './nixie-letter-h.png'
import letterAUrl from './nixie-letter-a.png'
import letterIUrl from './nixie-letter-i.png'
import letterNUrl from './nixie-letter-n.png'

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

/** 文字グリフの URL (添字は {@link NIXIE_LETTER_CHARS} の並びと対応)。 */
const LETTER_URLS = [letterCUrl, letterHUrl, letterAUrl, letterIUrl, letterNUrl]

/** 文字グリフが担う文字 (連鎖ポップアップのラベル「CHAIN」、Issue #330)。 */
export const NIXIE_LETTER_CHARS = 'CHAIN'

let digitTextures: (Texture | null)[] = DIGIT_URLS.map(() => null)
let plusTexture: Texture | null = null
let colonTexture: Texture | null = null
let dotTexture: Texture | null = null
let letterTextures: (Texture | null)[] = LETTER_URLS.map(() => null)

/**
 * ニキシー管アートワーク全点を読み込む。失敗しても例外を投げず、
 * 失敗した点だけ null のままにする (プレート・エフェクトと同じ契約)。
 */
export async function loadNixieTextures(): Promise<void> {
  const loadOrNull = async (url: string): Promise<Texture | null> => {
    // Issue #269: plates.ts と同じ流儀 (失敗時 1 回リトライ +
    // 最終失敗時は対象 URL を console.warn に残す)。null 許容の
    // 契約は維持し、最終失敗時はこの 1 点だけ null に落とす。
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const texture = await Assets.load<Texture>(url)
        // Issue #358: グリフは 96×144 の原画を小表示行 22px (約 6.5 倍
        // 縮小)・手数/補助行 18px (8 倍縮小) で表示するため、ミップ
        // マップ無し (Pixi 既定は autoGenerateMipmaps = false) では
        // 細いフィラメントがサンプリングの位相で欠落し、点状に
        // ジャギジャギして潰れて見えた。ミップマップ生成を有効にし、
        // 縮小時は面積平均された段を読むことでストロークを連続させる
        // (原画・質感は不変、サンプリングだけの適正化)。読み込みは
        // bootstrap で描画前に await されるため、初回アップロード時
        // に生成が効く。
        texture.source.autoGenerateMipmaps = true
        return texture
      } catch {
        // リトライへ進む (最終試行の失敗はループ後に warn する)。
      }
    }
    console.warn(`[nixie] failed to load texture after retry: ${url}`)
    return null
  }
  const [digits, plus, colon, dot, letters] = await Promise.all([
    Promise.all(DIGIT_URLS.map(loadOrNull)),
    loadOrNull(plusUrl),
    loadOrNull(colonUrl),
    loadOrNull(dotUrl),
    Promise.all(LETTER_URLS.map(loadOrNull)),
  ])
  digitTextures = digits
  plusTexture = plus
  colonTexture = colon
  dotTexture = dot
  letterTextures = letters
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

/**
 * `.` グリフ (Issue #228、リザルト情報の TIME 表示 `M:SS.mmm` 用)。
 * 生成方法は `tools/make-nixie-assets.py` の dot モード参照
 * (コロンの下ドットだけを残した派生グリフ)。未読み込み・失敗は null。
 */
export function getNixieDotTexture(): Texture | null {
  return dotTexture
}

/**
 * 文字グリフ 5 点 (Issue #330、連鎖ポップアップのラベル用)。
 * 添字は {@link NIXIE_LETTER_CHARS} ('CHAIN') の並びと対応し、
 * 未読み込み・失敗した点だけ null (他のグリフと同じ契約)。
 */
export function getNixieLetterTextures(): readonly (Texture | null)[] {
  return letterTextures
}
