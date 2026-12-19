/**
 * 写実プレート画像 (v2 ビジュアル)。
 *
 * v1 の「Graphics の矩形・グラデーションの組み合わせで水と光を描く」方式が
 * kako に却下されたため、背景・ビーカー・水の質感は AI 生成の写実画像
 * (プレート) が担い、コード描画はその上に乗る単純図形と動きだけに絞る。
 *
 * - `env-room.jpg`: 夜の実験室/水槽部屋の環境写真。
 *   真っ黒な虚空ではなく、水槽の光・棚の瓶・雨の窓といった「場所」が読める。
 *   Issue #111 以降、ステージ全体の背後はゲーム盤面プレート (下記
 *   `game-room.jpg` / `game-room-wide.jpg`) が担い、本写真を使うのは
 *   設定画面の背景だけになった。
 * - `beaker.jpg`: 水の入ったガラスビーカーの正面写真。
 *   盤面 (水の内側領域) と位置合わせするための内側矩形を
 *   {@link BEAKER_INNER} に実測値で持つ。
 * - `caustics.jpg`: コースティクス (水底の光の網目) のタイリングテクスチャ。
 *   プレートの上に薄く add 合成してゆっくり流す。
 * - `title-room.jpg`: タイトル画面専用の背景プレート (Issue #112、
 *   水彩の実験室と雨の窓)。使うのはタイトル画面だけ。あわせてタイトル
 *   専用のロゴ / メニュー画像 (title-logo.png / title-menu-*.png、
 *   生成は tools/make-title-assets.py) もここで読み込む。あわせて
 *   リザルト見出し画像 (result-heading-en-*.png、Issue #208、
 *   英語のみは Issue #262、同じ生成スクリプトの出力) と、
 *   設定画面見出し画像 (settings-heading-en.png、Issue #257、
 *   英語のみは Issue #262、同じ生成スクリプトの出力) と、
 *   ポーズ見出し画像 (pause-heading-en.png、Issue #43、
 *   英語のみ、同じ生成スクリプトの出力)
 *   もここで読み込む。
 * - `title-room-wide.jpg`: タイトル画面の横長用背景プレート (Issue #111)。
 *   縦長プレートを横長ビューへ cover で切り出すと構図が大きく欠けるため、
 *   ビューの向き ({@link PlateOrientation}) で `title-room.jpg` (縦長) と
 *   切り替える。切り替えは TitleScene のレイアウト適用時に行う。
 * - `game-room.jpg` / `game-room-wide.jpg`: ゲーム盤面の環境背景プレート
 *   (Issue #111、水彩の実験室)。縦長が `game-room.jpg`、横長が
 *   `game-room-wide.jpg` で、ステージ全体の背後 (main.ts の backdrop) に
 *   ビューの向きで切り替えて敷く。シングル / 対戦とも同じ backdrop を
 *   共有する。屈折用テクスチャ (水を通して見える背景) も env 写真では
 *   なくこの 2 点から向き別に生成し、タッチを揃える。
 *   設定画面の背景は従来通り `env-room.jpg` のまま変えない。
 *
 * 読み込みは `main.ts` の bootstrap で {@link loadPlates} を await する。
 * テスト (jsdom) や読み込み失敗時はテクスチャが null のままで、
 * 各シーンはプレート無しでも従来通り動作する (装飾レイヤー扱い)。
 */
import { Assets, Texture } from 'pixi.js'
import beakerUrl from './beaker.jpg'
import causticsUrl from './caustics.jpg'
import envUrl from './env-room.jpg'
import gameRoomUrl from './game-room.jpg'
import gameRoomWideUrl from './game-room-wide.jpg'
import titleRoomUrl from './title-room.jpg'
import titleRoomWideUrl from './title-room-wide.jpg'
import titleLogoUrl from './title-logo.png'
import titleMenuJaContinueUrl from './title-menu-ja-continue.png'
import titleMenuJaSingleUrl from './title-menu-ja-single.png'
import titleMenuJaBattleUrl from './title-menu-ja-battle.png'
import titleMenuJaOptionsUrl from './title-menu-ja-options.png'
import titleMenuJaProblemUrl from './title-menu-ja-problem.png'
import titleMenuEnContinueUrl from './title-menu-en-continue.png'
import titleMenuEnSingleUrl from './title-menu-en-single.png'
import titleMenuEnBattleUrl from './title-menu-en-battle.png'
import titleMenuEnProblemUrl from './title-menu-en-problem.png'
import titleMenuEnOptionsUrl from './title-menu-en-options.png'
import titleMenuJaHowtoUrl from './title-menu-ja-howto.png'
import titleMenuEnHowtoUrl from './title-menu-en-howto.png'
import howtoDiagramUrl from './howto-diagram.png'
import menuSetupJaStartUrl from './menu-setup-ja-start.png'
import menuSetupEnStartUrl from './menu-setup-en-start.png'
import menuResultJaRetryUrl from './menu-result-ja-retry.png'
import menuResultJaReplayUrl from './menu-result-ja-replay.png'
import menuResultEnRetryUrl from './menu-result-en-retry.png'
import menuResultEnReplayUrl from './menu-result-en-replay.png'
import resultHeadingEnGameoverUrl from './result-heading-en-gameover.png'
import resultHeadingEnClearedUrl from './result-heading-en-cleared.png'
import resultHeadingEnWinUrl from './result-heading-en-win.png'
import resultHeadingEnLoseUrl from './result-heading-en-lose.png'
import settingsHeadingEnUrl from './settings-heading-en.png'
import pauseHeadingEnUrl from './pause-heading-en.png'
import type { Language } from '../lib/language'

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
 * ビーカー写真の外形シルエット (Issue #92): 高さ方向の比率 v ごとに、
 * ガラス外形の左端・右端 (0..1 の比率) を実測したプロファイル。
 *
 * 実測方法 (2026-12-06、プレート再生成後も再照合済み): 各行の
 * 水平方向の輝度勾配が最大になる列を外形の縁として読み取った。
 * 本体 (v ≤ 0.92) はほぼ直線の円筒で左 0.083 / 右 0.915、底は
 * v ≈ 0.92 から丸く窄まり、v = {@link BEAKER_SILHOUETTE_BOTTOM_V}
 * がガラス底面の下端 (これより下は台の反射でガラスは無い)。
 * 右壁は写真上も薄く (内壁 0.9 に対し外形 0.915)、左壁 (0.128 に
 * 対し 0.083) より薄いのは実測どおりの非対称性。
 *
 * プレート写真は矩形だが、ビーカーの実シルエットはこのプロファイル
 * の内側だけにある。結露 (CondensationSystem) は滴の描画範囲が
 * この内側に収まることを保証するために使う。
 */
export const BEAKER_SILHOUETTE_PROFILE: readonly {
  v: number
  left: number
  right: number
}[] = [
  { v: 0, left: 0.083, right: 0.915 },
  { v: 0.92, left: 0.083, right: 0.915 },
  { v: 0.93, left: 0.12, right: 0.88 },
  { v: 0.94, left: 0.14, right: 0.855 },
  { v: 0.95, left: 0.19, right: 0.81 },
  { v: 0.965, left: 0.19, right: 0.81 },
]

/** ガラス底面の下端の v。これより下にガラス外形は無い (Issue #92)。 */
export const BEAKER_SILHOUETTE_BOTTOM_V = 0.965

/**
 * v におけるビーカー外形の左右端 (純粋関数、Issue #92)。
 * プロファイルの節点間は線形補間する。v が [0, BOTTOM_V] の外なら
 * null (その高さにガラスは無い)。
 */
export function beakerSilhouetteAt(
  v: number
): { left: number; right: number } | null {
  if (!Number.isFinite(v) || v < 0 || v > BEAKER_SILHOUETTE_BOTTOM_V) {
    return null
  }
  const p = BEAKER_SILHOUETTE_PROFILE
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i]
    const b = p[i + 1]
    if (v <= b.v) {
      const t = b.v === a.v ? 0 : (v - a.v) / (b.v - a.v)
      return {
        left: a.left + (b.left - a.left) * t,
        right: a.right + (b.right - a.right) * t,
      }
    }
  }
  const last = p[p.length - 1]
  return { left: last.left, right: last.right }
}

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
  return 1 - (1 - WATER_MASK_ALPHA) * waterRegionFactor(u, v)
}

/**
 * UV 座標に対する水域係数 (Issue #79): BEAKER_INNER の内側で 1、
 * 外で 0、縁は {@link WATER_MASK_EDGE_BLUR_PX} の帯で smoothstep 遷移。
 * 屈折スプライトのマスク生成とテストが共有する純粋関数。
 */
export function waterRegionFactor(u: number, v: number): number {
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
  return t * t * (3 - 2 * t)
}

/** 屈折用に背景プレートをぼかす量 [プレートテクスチャ px] (Issue #79、読み込み時事前計算)。 */
export const REFRACTION_BLUR_PX = 6
/** 屈折スプライトのビュー論理 px でのずらし量 (Issue #79)。レンズで位置がずれる見え方。 */
export const REFRACTION_OFFSET_X_PX = 3
export const REFRACTION_OFFSET_Y_PX = 2

/**
 * 底ガラスバンドの開始位置: BEAKER_INNER.bottom からプレート高さ比で
 * この分だけ上からバンドが始まる (Issue #79、Issue #205 で 0.02 → 0.035 に拡大)。
 */
export const BASE_GLASS_RISE_RATIO = 0.035
/** 底ガラスバンドの最大 alpha 係数 (縁フェード適用前、Issue #79、Issue #205 で 0.45 → 0.65 に強化)。実際の alpha は baseGlassEdgeFactor との積になり、プレート底面 v=1 では 0、中央列のピークは v≈0.94 付近で約 0.16。 */
export const BASE_GLASS_MAX_ALPHA = 0.65

/**
 * プレート UV の v に対する底ガラス係数 (Issue #79、純粋関数)。
 * バンド開始 (bottom - BASE_GLASS_RISE_RATIO) より上は 0、そこから
 * v=1 (プレート底面) で 1 になるよう smoothstep する。
 */
export function baseGlassFactor(v: number): number {
  const v0 = BEAKER_INNER.bottom - BASE_GLASS_RISE_RATIO
  if (v <= v0) return 0
  if (v >= 1) return 1
  const t = (v - v0) / (1 - v0)
  return t * t * (3 - 2 * t)
}

/**
 * 底ガラス帯の縁フェード幅 (UV 比、Issue #79 レビュー S2)。
 * フェザーマスクの外周フェード (各辺 12%) と同じ値で、帯の左右端と
 * 下端が写真の溶け方と揃ってフェードするよう、テクスチャ生成時に
 * alpha へ焼き込む (帯はプレートの下端 12% 帯とほぼ重なるため)。
 */
export const BASE_GLASS_EDGE_FADE_RATIO = 0.12

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

/**
 * 底ガラス帯の縁係数 (Issue #79、純粋関数): 左右端と下端で
 * {@link BASE_GLASS_EDGE_FADE_RATIO} の幅だけ直線フェードする。
 * フェザーマスクが destination-out グラデーションを辺ごとに順に
 * 掛けるのと同じく、各辺の係数の積で表す。帯の上端側は
 * {@link baseGlassFactor} の smoothstep が 0 から立ち上がるため
 * 縦方向のフェードは下端のみ。
 */
export function baseGlassEdgeFactor(u: number, v: number): number {
  const r = BASE_GLASS_EDGE_FADE_RATIO
  return clamp01(u / r) * clamp01((1 - u) / r) * clamp01((1 - v) / r)
}

/**
 * プレート UV に対する底ガラス帯の alpha (Issue #79、純粋関数)。
 * 縦方向の濃さ ({@link baseGlassFactor} × {@link BASE_GLASS_MAX_ALPHA})
 * に縁係数 ({@link baseGlassEdgeFactor}) を掛けたもの。テクスチャ生成と
 * テストが共有する。
 */
export function baseGlassAlpha(u: number, v: number): number {
  return baseGlassFactor(v) * BASE_GLASS_MAX_ALPHA * baseGlassEdgeFactor(u, v)
}

/**
 * タイトル画面メイン段のメニュー項目 (Issue #112、problem は Issue #187)。
 * howto は Issue #365 のあそびかた入口行: メイン段の常設スタックには
 * 積まず、スタック先頭行の上に分離配置する独立行だが、素材・テクスチャ・
 * インク幾何の扱いは他の行と同一の流儀でここに登録する。
 */
export type TitleMenuKind =
  | 'continue'
  | 'single'
  | 'battle'
  | 'problem'
  | 'options'
  | 'howto'

/** リザルト見出しの種類 (Issue #208)。ResultScene の ResultKind のうち
 * 'timeAttack' は 'cleared' の画像を使うため、ここには含めない。 */
export type ResultHeadingKind = 'gameover' | 'cleared' | 'win' | 'lose'

const RESULT_HEADING_URLS: Record<ResultHeadingKind, string> = {
  gameover: resultHeadingEnGameoverUrl,
  cleared: resultHeadingEnClearedUrl,
  win: resultHeadingEnWinUrl,
  lose: resultHeadingEnLoseUrl,
}

/**
 * 設定画面見出しの画像 (Issue #257、英語のみは Issue #262)。
 * リザルト見出しと同じ見出し系統
 * (`tools/make-title-assets.py` の render_heading 出力) の画面見出し
 * 専用アセットで、リザルト見出しとは別系統のファイル名にする。
 * 見出しは両 UI 言語とも英語のみ。
 */
const SETTINGS_HEADING_URL = settingsHeadingEnUrl

/**
 * ポーズ見出しの画像 (Issue #43、英語のみ)。
 * リザルト見出しと同じ見出し系統
 * (`tools/make-title-assets.py` の render_heading 出力) の一時停止
 * オーバーレイ専用アセットで、リザルト見出し・設定画面見出しとは
 * 別系統のファイル名にする。見出しは両 UI 言語とも英語のみ
 * (Issue #262 の見出し方針)。
 */
const PAUSE_HEADING_URL = pauseHeadingEnUrl

const TITLE_MENU_URLS: Record<Language, Record<TitleMenuKind, string>> = {
  ja: {
    continue: titleMenuJaContinueUrl,
    single: titleMenuJaSingleUrl,
    battle: titleMenuJaBattleUrl,
    problem: titleMenuJaProblemUrl,
    options: titleMenuJaOptionsUrl,
    howto: titleMenuJaHowtoUrl,
  },
  en: {
    continue: titleMenuEnContinueUrl,
    single: titleMenuEnSingleUrl,
    battle: titleMenuEnBattleUrl,
    problem: titleMenuEnProblemUrl,
    options: titleMenuEnOptionsUrl,
    howto: titleMenuEnHowtoUrl,
  },
}

/**
 * 設定画面見出し画像 (Issue #257、英語のみは Issue #262)。
 * 両 UI 言語とも英語アセット 1 点。未読み込み時は null
 * (OptionsScene は Text 見出しへフォールバックする)。
 */
export function getSettingsHeadingTexture(): Texture | null {
  return settingsHeadingTexture
}

/**
 * ポーズ見出し画像 (Issue #43、英語のみ)。
 * 両 UI 言語とも英語アセット 1 点。未読み込み時は null
 * (PauseOverlay は Text 見出しへフォールバックする)。
 */
export function getPauseHeadingTexture(): Texture | null {
  return pauseHeadingTexture
}

/**
 * 選択段「はじめる」の画像 (Issue #228)。メイン段と同じ MENU スタイル
 * (`tools/make-title-assets.py` の SETUP_ITEMS)。
 */
const SETUP_START_URLS: Record<Language, string> = {
  ja: menuSetupJaStartUrl,
  en: menuSetupEnStartUrl,
}

/**
 * リザルト操作行の種別 (Issue #228)。
 * 棋譜行 ('yaml') は Issue #343 で結果画面から撤去した
 * (棋譜ダウンロードはリプレイ画面に一本化)。
 */
export type ResultRowKind = 'retry' | 'replay'

/**
 * リザルト操作行の画像 (Issue #228)。メイン段と同じ MENU スタイル
 * (`tools/make-title-assets.py` の RESULT_ITEMS)。
 */
const RESULT_ROW_URLS: Record<Language, Record<ResultRowKind, string>> = {
  ja: {
    retry: menuResultJaRetryUrl,
    replay: menuResultJaReplayUrl,
  },
  en: {
    retry: menuResultEnRetryUrl,
    replay: menuResultEnReplayUrl,
  },
}

/**
 * 背景プレートの向き (Issue #111)。ビューの向き (縦長 = portrait、
 * それ以外 = landscape、`layoutModeForWindow` と同じ規則) で
 * タイトル / ゲーム盤面の背景プレートと屈折用テクスチャを切り替える。
 */
export type PlateOrientation = 'portrait' | 'landscape'

let beakerTexture: Texture | null = null
let envTexture: Texture | null = null
let titleRoomTexture: Texture | null = null
let titleRoomWideTexture: Texture | null = null
let gameRoomTexture: Texture | null = null
let gameRoomWideTexture: Texture | null = null
let titleLogoTexture: Texture | null = null
const titleMenuTextures: Record<
  Language,
  Record<TitleMenuKind, Texture | null>
> = {
  ja: {
    continue: null,
    single: null,
    battle: null,
    problem: null,
    options: null,
    howto: null,
  },
  en: {
    continue: null,
    single: null,
    battle: null,
    problem: null,
    options: null,
    howto: null,
  },
}
const resultHeadingTextures: Record<ResultHeadingKind, Texture | null> = {
  gameover: null,
  cleared: null,
  win: null,
  lose: null,
}
let settingsHeadingTexture: Texture | null = null
let pauseHeadingTexture: Texture | null = null
let howtoDiagramTexture: Texture | null = null
const setupStartTextures: Record<Language, Texture | null> = {
  ja: null,
  en: null,
}
const resultRowTextures: Record<
  Language,
  Record<ResultRowKind, Texture | null>
> = {
  ja: { retry: null, replay: null },
  en: { retry: null, replay: null },
}
let causticsTexture: Texture | null = null
let featherTexture: Texture | null = null
let refractedGameTextures: Record<PlateOrientation, Texture | null> = {
  portrait: null,
  landscape: null,
}
let waterRegionMaskTexture: Texture | null = null
let contactShadowTexture: Texture | null = null
let baseGlassTexture: Texture | null = null

/**
 * 背景プレート画像を Canvas に描き blur を掛けた屈折用テクスチャ
 * (Issue #79、Issue #111 で生成元を env 写真からゲーム盤面プレートへ変更)。
 * 読み込み時に一度だけ事前生成し、毎フレームの処理は使わない。
 * 描画可能な画像ソースが無い・例外時は null (blur なしコピーも作らない:
 * 鮮明なコピーを重ねても屈折にはならず無駄なため)。
 */
function createRefractedPlateTexture(source: Texture | null): Texture | null {
  try {
    if (!source || typeof document === 'undefined') return null
    const resource = (
      source.source as unknown as {
        resource?: CanvasImageSource & { width: number; height: number }
      }
    )?.resource
    if (!resource || !(resource.width > 0) || !(resource.height > 0)) {
      return null
    }
    const canvas = document.createElement('canvas')
    canvas.width = resource.width
    canvas.height = resource.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    // Canvas 2D filter 対応の有無はプロパティの存在で判定する
    // (未対応環境 = Safari 17 以前等では ctx.filter 自体が無い)。
    // 未対応なら blur なしの鮮明なコピーが屈折として重なってしまう
    // (ずれた二重像になる) ため、屈折テクスチャ自体を作らない
    // (doc コメント通り)。
    if (typeof ctx.filter !== 'string') return null
    ctx.filter = `blur(${REFRACTION_BLUR_PX}px)`
    ctx.drawImage(resource, 0, 0)
    return Texture.from(canvas)
  } catch {
    return null
  }
}

/** 水域だけを抜くマスク (屈折スプライト用、フェザーマスクと同じ流儀)。 */
function createWaterRegionMaskTexture(): Texture | null {
  try {
    if (typeof document === 'undefined') return null
    const width = FEATHER_MASK_WIDTH
    const height = FEATHER_MASK_HEIGHT
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    const image = ctx.createImageData(width, height)
    const data = image.data
    for (let y = 0; y < height; y++) {
      const v = (y + 0.5) / height
      for (let x = 0; x < width; x++) {
        const u = (x + 0.5) / width
        const i = (y * width + x) * 4
        data[i] = 255
        data[i + 1] = 255
        data[i + 2] = 255
        data[i + 3] = Math.round(255 * waterRegionFactor(u, v))
      }
    }
    ctx.putImageData(image, 0, 0)
    return Texture.from(canvas)
  } catch {
    return null
  }
}

/**
 * 接地影テクスチャ (Issue #79、Issue #205 でグラデーションを強化:
 * 中心 0.9 → 0.95、中間ストップを 0.55/0.45 → 0.6/0.6 へ広げて濃い芯を太くした)。
 * 色は DESIGN.md §6/§7 の規約で純黒を使わず紺紫系の濃色にする。
 */
function createContactShadowTexture(): Texture | null {
  try {
    if (typeof document === 'undefined') return null
    const canvas = document.createElement('canvas')
    canvas.width = 256
    canvas.height = 64
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.save()
    ctx.translate(128, 32)
    ctx.scale(1, 64 / 256)
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 128)
    grad.addColorStop(0, 'rgba(10,8,28,0.95)')
    grad.addColorStop(0.6, 'rgba(10,8,28,0.6)')
    grad.addColorStop(1, 'rgba(10,8,28,0)')
    ctx.fillStyle = grad
    ctx.fillRect(-128, -128, 256, 256)
    ctx.restore()
    return Texture.from(canvas)
  } catch {
    return null
  }
}

/** 底ガラステクスチャの寸法 (Issue #79)。縁フェードを焼き込むため 2D にする。 */
const BASE_GLASS_TEXTURE_WIDTH = 256
const BASE_GLASS_TEXTURE_HEIGHT = 64

/**
 * 底ガラスバンド用テクスチャ (Issue #79): 濃色 rgb(13,16,44) の全面に、
 * {@link baseGlassAlpha} を画素ごとに alpha として焼き込む。縦の濃さに
 * 加え左右・下端の縁フェードも含むため、帯を無マスクで重ねても矩形の
 * 硬い縁が写真の外側に出ない (レビュー S2)。
 */
function createBaseGlassTexture(): Texture | null {
  try {
    if (typeof document === 'undefined') return null
    const width = BASE_GLASS_TEXTURE_WIDTH
    const height = BASE_GLASS_TEXTURE_HEIGHT
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    // バンド帯 [v0, 1] の範囲で使うため、テクスチャ全体がその帯に
    // 対応するよう v を帯範囲に写して係数を評価する。
    const v0 = BEAKER_INNER.bottom - BASE_GLASS_RISE_RATIO
    const image = ctx.createImageData(width, height)
    const data = image.data
    for (let y = 0; y < height; y++) {
      const v = v0 + ((y + 0.5) / height) * (1 - v0)
      for (let x = 0; x < width; x++) {
        const u = (x + 0.5) / width
        const i = (y * width + x) * 4
        data[i] = 13
        data[i + 1] = 16
        data[i + 2] = 44
        data[i + 3] = Math.round(255 * baseGlassAlpha(u, v))
      }
    }
    ctx.putImageData(image, 0, 0)
    return Texture.from(canvas)
  } catch {
    return null
  }
}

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
 * 全プレートアセットを読み込む: ビーカー / 環境 / コースティクス、
 * ゲーム盤面プレート 2 点 (縦長・横長)、タイトル画面プレート 2 点
 * (縦長・横長)、タイトルロゴ、言語別メニュー画像 12 点 (2 言語 ×
 * 6 項目、howto は Issue #365)、あそびかた図シート 1 点
 * (Issue #365)、英語リザルト見出し画像 4 点 (Issue #208、英語のみは
 * Issue #262)、英語設定画面見出し画像 1 点 (Issue #257、
 * 英語のみは Issue #262)、英語ポーズ見出し画像 1 点 (Issue #43)。
 * 失敗しても例外を投げず、失敗した点だけ null のままにする。
 * あわせてフェザーマスクと向き別屈折テクスチャも事前生成する。
 *
 * 読み込みはアセット単位で独立させる (Issue #64 should#2): 1 点の
 * 失敗で全プレートが落ちると、残りの写真まで失われて背景が丸ごと
 * フォールバックしてしまう。各 getter の利用側は元々 null を許容する
 * 設計なので、成功したものだけを生かす。
 */
export async function loadPlates(): Promise<void> {
  const loadOrNull = async (url: string): Promise<Texture | null> => {
    // Issue #269: 一過性のアセット取得失敗 (デプロイ直後のキャッシュ
    // 混在でハッシュ付きアセットが 404 になる等) でプレートが無言で
    // 消えないよう、失敗時は 1 回だけリトライし、それでも失敗したら
    // 対象 URL を console.warn に残す (無言の null 化はしない)。
    // null 許容の契約自体は維持する: 最終失敗時はこの 1 点だけ null。
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await Assets.load<Texture>(url)
      } catch {
        // リトライへ進む (最終試行の失敗はループ後に warn する)。
      }
    }
    console.warn(`[plates] failed to load texture after retry: ${url}`)
    return null
  }
  const [beaker, env, caustics, gameRoom, gameRoomWide] = await Promise.all([
    loadOrNull(beakerUrl),
    loadOrNull(envUrl),
    loadOrNull(causticsUrl),
    loadOrNull(gameRoomUrl),
    loadOrNull(gameRoomWideUrl),
  ])
  beakerTexture = beaker
  envTexture = env
  causticsTexture = caustics
  gameRoomTexture = gameRoom
  gameRoomWideTexture = gameRoomWide
  // タイトル画面専用アセット (Issue #112): 背景プレート title-room.jpg
  // (縦長) と title-room-wide.jpg (横長、Issue #111。タイトル画面だけが
  // ビューの向きで切り替えて使い、設定画面の背景は従来通り
  // env-room.jpg)、LED ドットロゴ、言語別メニュー画像。
  // こちらもアセット単位で独立に読み、失敗した点だけ null に落とす。
  const titleLangs = ['ja', 'en'] as const
  const titleKinds = [
    'continue',
    'single',
    'battle',
    'problem',
    'options',
    'howto',
  ] as const
  const [titleRoom, titleRoomWide, titleLogo, ...titleMenus] =
    await Promise.all([
      loadOrNull(titleRoomUrl),
      loadOrNull(titleRoomWideUrl),
      loadOrNull(titleLogoUrl),
      ...titleLangs.flatMap(lang =>
        titleKinds.map(kind => loadOrNull(TITLE_MENU_URLS[lang][kind]))
      ),
    ])
  titleRoomTexture = titleRoom
  titleRoomWideTexture = titleRoomWide
  titleLogoTexture = titleLogo
  titleLangs.forEach((lang, langIndex) => {
    titleKinds.forEach((kind, kindIndex) => {
      titleMenuTextures[lang][kind] =
        titleMenus[langIndex * titleKinds.length + kindIndex]
    })
  })
  // リザルト見出し画像 (Issue #208): タイトル文字と同じ生成スクリプトの
  // 出力。こちらもアセット単位で独立に読み、失敗した点だけ null に落とす
  // (ResultScene は null の間は従来の Text 見出しへフォールバックする)。
  const headingKinds = ['gameover', 'cleared', 'win', 'lose'] as const
  const headingTextures = await Promise.all(
    headingKinds.map(kind => loadOrNull(RESULT_HEADING_URLS[kind]))
  )
  headingKinds.forEach((kind, kindIndex) => {
    resultHeadingTextures[kind] = headingTextures[kindIndex]
  })
  // 設定画面見出し画像 (Issue #257): リザルト見出しと同じ生成
  // スクリプトの出力。こちらもアセット単位で独立に読み、失敗した点
  // だけ null に落とす (OptionsScene は null の間は Text 見出しへ
  // フォールバックする)。
  settingsHeadingTexture = await loadOrNull(SETTINGS_HEADING_URL)
  // ポーズ見出し画像 (Issue #43): リザルト見出しと同じ生成
  // スクリプトの出力。こちらもアセット単位で独立に読み、失敗した点
  // だけ null に落とす (PauseOverlay は null の間は Text 見出しへ
  // フォールバックする)。
  pauseHeadingTexture = await loadOrNull(PAUSE_HEADING_URL)
  // あそびかた図シート (Issue #365): 言葉に依存しない白線画 11 コマの
  // 確定版アセット (2304×3072、透明背景)。言語共通の 1 点だけを読み、
  // 失敗した場合は null のままにする (HowToScene は図なしでも開ける)。
  howtoDiagramTexture = await loadOrNull(howtoDiagramUrl)
  // 選択段「はじめる」/ リザルト操作行の画像 (Issue #228): メイン段と
  // 同じ MENU スタイルの生成画像。こちらもアセット単位で独立に読む。
  const setupStartLoaded = await Promise.all(
    titleLangs.map(lang => loadOrNull(SETUP_START_URLS[lang]))
  )
  titleLangs.forEach((lang, i) => {
    setupStartTextures[lang] = setupStartLoaded[i]
  })
  const resultRowKinds = ['retry', 'replay'] as const
  const resultRowLoaded = await Promise.all(
    titleLangs.flatMap(lang =>
      resultRowKinds.map(kind => loadOrNull(RESULT_ROW_URLS[lang][kind]))
    )
  )
  titleLangs.forEach((lang, langIndex) => {
    resultRowKinds.forEach((kind, kindIndex) => {
      resultRowTextures[lang][kind] =
        resultRowLoaded[langIndex * resultRowKinds.length + kindIndex]
    })
  })
  if (causticsTexture) {
    // コースティクスは TilingSprite で流すため繰り返しを許可する。
    causticsTexture.source.wrapMode = 'repeat'
  }
  // フェザーマスクはコード生成 (Canvas) で画像読み込みとは独立。
  featherTexture = createFeatherTexture()
  // 屈折用テクスチャも読み込み時に事前生成する (Issue #79)。
  // Issue #111: 生成元は env 写真ではなくゲーム盤面プレートにし、
  // 向き別 (縦長 game-room.jpg 1184×2096 / 横長 game-room-wide.jpg
  // 1920×1280) に 1 点ずつ作る。水を通して見える背景のタッチを
  // 実際の backdrop と揃えるためである。
  // 水域マスク / 接地影 / 底ガラスは各 getter の初回アクセス時に
  // 遅延生成する (生成は一度きりで毎フレームではない)。
  refractedGameTextures = {
    portrait: createRefractedPlateTexture(gameRoomTexture),
    landscape: createRefractedPlateTexture(gameRoomWideTexture),
  }
}

export function getBeakerTexture(): Texture | null {
  return beakerTexture
}

export function getEnvTexture(): Texture | null {
  return envTexture
}

/**
 * タイトル画面専用の背景プレート (Issue #112、向き切り替えは Issue #111)。
 *
 * 引数なしでは従来通り縦長プレート (title-room.jpg) を返す。
 * 向きを指定するとその向きのプレートを返し、その向きの読み込みに
 * 失敗している場合はもう一方の向きへフォールバックする (横長が
 * 無ければ従来通り縦長プレートを横長ビューへ cover で敷く)。
 * 両方とも無い場合は null。
 */
export function getTitleRoomTexture(
  orientation: PlateOrientation = 'portrait'
): Texture | null {
  return orientation === 'landscape'
    ? (titleRoomWideTexture ?? titleRoomTexture)
    : (titleRoomTexture ?? titleRoomWideTexture)
}

/**
 * ゲーム盤面の環境背景プレート (Issue #111)。
 *
 * 向きで 1 点を選ぶ (縦長 = game-room.jpg、横長 = game-room-wide.jpg)。
 * 指定した向きの読み込みに失敗している場合はもう一方の向きへ
 * フォールバックし、両方とも無い場合は null。
 */
export function getGameRoomTexture(
  orientation: PlateOrientation
): Texture | null {
  return orientation === 'landscape'
    ? (gameRoomWideTexture ?? gameRoomTexture)
    : (gameRoomTexture ?? gameRoomWideTexture)
}

/** タイトル画面の LED ドットロゴ (Issue #112)。未読み込み時は null。 */
export function getTitleLogoTexture(): Texture | null {
  return titleLogoTexture
}

/**
 * タイトル画面メイン段のメニュー画像 (Issue #112)。
 * 言語 × 項目で 1 点。未読み込み時は null。
 */
export function getTitleMenuTexture(
  lang: Language,
  kind: TitleMenuKind
): Texture | null {
  return titleMenuTextures[lang][kind]
}

/**
 * あそびかた図シート (Issue #365)。白線画 11 コマ・透明背景の
 * 言語共通アセット。未読み込み時は null (HowToScene は図を描かない)。
 * シートのグリフ線は端まで届いているため、四辺のフェザーは
 * HowToScene が実行時にマスクで掛ける (本テクスチャ自体は無加工)。
 */
export function getHowtoDiagramTexture(): Texture | null {
  return howtoDiagramTexture
}

/**
 * リザルト見出し画像 (Issue #208、英語のみは Issue #262)。
 * 両 UI 言語とも英語アセットを、見出し種別で 1 点返す。
 * 未読み込み時は null
 * (ResultScene は Text 見出しへフォールバックする)。
 */
export function getResultHeadingTexture(
  kind: ResultHeadingKind
): Texture | null {
  return resultHeadingTextures[kind]
}

/**
 * 選択段「はじめる」の画像 (Issue #228)。
 * 言語で 1 点。未読み込み時は null (TitleScene はテキストへ倒す)。
 */
export function getSetupStartTexture(lang: Language): Texture | null {
  return setupStartTextures[lang]
}

/**
 * リザルト操作行の画像 (Issue #228)。
 * 言語 × 行種別で 1 点。未読み込み時は null
 * (ResultScene はテキスト行へフォールバックする)。
 */
export function getResultRowTexture(
  lang: Language,
  kind: ResultRowKind
): Texture | null {
  return resultRowTextures[lang][kind]
}

/**
 * メニュー画像アセットのインク (文字の芯) の幾何 (Issue #272)。
 *
 * 生成画像 (MENU スタイル) はテキストのバウンディングボックスに
 * 一律 48px の余白を付けたキャンバスであり、スプライトはキャンバス
 * 右端を画面の右マージンへアンカーする。しかし表示は高さ基準の
 * 一様スケール (menuImageHeight / キャンバス高) のため、インク右端の
 * マージンからの引っ込み量は `右余白 (実ピクセル) × スケール` で
 * 決まり、キャンバス高が言語で違う (英語は大文字だけなので
 * バウンディングボックスが低く 191–195px、和文は 208–220px) ぶん、
 * 英語のインクが和文より内側に引っ込む (タイトル「問題」で
 * 最大 ≈5.6px、リザルト「棋譜」で ≈6.0px)。Issue #272 の指摘
 * (「英語にしたとき右寄せになってない」) の画像行側の根本原因。
 *
 * 対策はアセット再生成ではなくアンカー計算側の補正とする: 各
 * アセットについて「白芯 (alpha > 200 かつ R > 200) の最も右の
 * 画素列からキャンバス右端までの距離」とキャンバス高を実測して
 * 持ち、表示時に和文アセットの引っ込み量との差分だけスプライトを
 * 水平にずらし、インク右端を両言語で同じ線に揃える。和文は
 * 基準 (ずらし 0) のため画素単位で従来通り変わらない。実測値の
 * 正本は本表であり、`src/assets/menuInk.test.ts` が実 PNG を
 * デコードして本表と一致することを固定する (アセット再生成で
 * 幾何が変わったらテストが落ちて知らせる)。
 */
export interface MenuInkMetrics {
  /** キャンバス高 [px]。 */
  canvasHeightPx: number
  /** 白芯の右端からキャンバス右端までの距離 [px]。 */
  coreRightPadPx: number
}

/** タイトルメイン段メニュー画像のインク幾何 (Issue #272 実測)。 */
export const TITLE_MENU_INK: Record<
  Language,
  Record<TitleMenuKind, MenuInkMetrics>
> = {
  ja: {
    continue: { canvasHeightPx: 217, coreRightPadPx: 64 },
    single: { canvasHeightPx: 220, coreRightPadPx: 52 },
    battle: { canvasHeightPx: 211, coreRightPadPx: 52 },
    problem: { canvasHeightPx: 214, coreRightPadPx: 51 },
    options: { canvasHeightPx: 219, coreRightPadPx: 53 },
    howto: { canvasHeightPx: 216, coreRightPadPx: 59 },
  },
  en: {
    continue: { canvasHeightPx: 195, coreRightPadPx: 56 },
    single: { canvasHeightPx: 195, coreRightPadPx: 55 },
    battle: { canvasHeightPx: 191, coreRightPadPx: 56 },
    problem: { canvasHeightPx: 195, coreRightPadPx: 56 },
    options: { canvasHeightPx: 195, coreRightPadPx: 53 },
    howto: { canvasHeightPx: 195, coreRightPadPx: 49 },
  },
}

/** 選択段「はじめる」画像のインク幾何 (Issue #272 実測)。 */
export const SETUP_START_INK: Record<Language, MenuInkMetrics> = {
  ja: { canvasHeightPx: 208, coreRightPadPx: 64 },
  en: { canvasHeightPx: 195, coreRightPadPx: 52 },
}

/** リザルト操作行画像のインク幾何 (Issue #272 実測)。 */
export const RESULT_ROW_INK: Record<
  Language,
  Record<ResultRowKind, MenuInkMetrics>
> = {
  ja: {
    retry: { canvasHeightPx: 218, coreRightPadPx: 53 },
    replay: { canvasHeightPx: 218, coreRightPadPx: 54 },
  },
  en: {
    retry: { canvasHeightPx: 191, coreRightPadPx: 49 },
    replay: { canvasHeightPx: 195, coreRightPadPx: 49 },
  },
}

/**
 * 表示高さ `displayHeightPx` で表示したときのインク右端の
 * 引っ込み量 [px] (キャンバス右端基準、純粋関数、Issue #272)。
 */
export function menuInkInsetPx(
  metrics: MenuInkMetrics,
  displayHeightPx: number
): number {
  return metrics.coreRightPadPx * (displayHeightPx / metrics.canvasHeightPx)
}

/**
 * インク右端を和文アセットの引っ込み量へ揃えるためのスプライトの
 * 水平ずらし [px] (純粋関数、Issue #272)。正 = 右へずらす。
 * 和文アセット同士では 0 になる。
 */
export function menuInkShiftPx(
  current: MenuInkMetrics,
  jaReference: MenuInkMetrics,
  displayHeightPx: number
): number {
  return (
    menuInkInsetPx(current, displayHeightPx) -
    menuInkInsetPx(jaReference, displayHeightPx)
  )
}

/** タイトルメイン段の行のインク補正ずらし [px] (Issue #272)。 */
export function titleMenuInkShiftPx(
  lang: Language,
  kind: TitleMenuKind,
  displayHeightPx: number
): number {
  return menuInkShiftPx(
    TITLE_MENU_INK[lang][kind],
    TITLE_MENU_INK.ja[kind],
    displayHeightPx
  )
}

/** 選択段「はじめる」行のインク補正ずらし [px] (Issue #272)。 */
export function setupStartInkShiftPx(
  lang: Language,
  displayHeightPx: number
): number {
  return menuInkShiftPx(
    SETUP_START_INK[lang],
    SETUP_START_INK.ja,
    displayHeightPx
  )
}

/** リザルト操作行のインク補正ずらし [px] (Issue #272)。 */
export function resultRowInkShiftPx(
  lang: Language,
  kind: ResultRowKind,
  displayHeightPx: number
): number {
  return menuInkShiftPx(
    RESULT_ROW_INK[lang][kind],
    RESULT_ROW_INK.ja[kind],
    displayHeightPx
  )
}

export function getCausticsTexture(): Texture | null {
  return causticsTexture
}

export function getFeatherTexture(): Texture | null {
  return featherTexture
}

/**
 * 屈折用に事前ぼかししたゲーム盤面プレート (Issue #79、生成元変更は
 * Issue #111)。向きで 1 点を選ぶ。指定した向きの屈折テクスチャが
 * 生成できていない場合はもう一方の向きへフォールバックし (配置は
 * テクスチャ寸法から cover で導くため向きが違っても破綻しない)、
 * 両方とも無い場合は null。
 */
export function getRefractedGameTexture(
  orientation: PlateOrientation
): Texture | null {
  return orientation === 'landscape'
    ? (refractedGameTextures.landscape ?? refractedGameTextures.portrait)
    : (refractedGameTextures.portrait ?? refractedGameTextures.landscape)
}

/** 水域マスク (屈折スプライト用、Issue #79)。遅延生成・null 安全。 */
export function getWaterRegionMaskTexture(): Texture | null {
  if (!waterRegionMaskTexture) {
    waterRegionMaskTexture = createWaterRegionMaskTexture()
  }
  return waterRegionMaskTexture
}

/** 接地影の共有テクスチャ (Issue #79)。遅延生成・null 安全。 */
export function getContactShadowTexture(): Texture | null {
  if (!contactShadowTexture) {
    contactShadowTexture = createContactShadowTexture()
  }
  return contactShadowTexture
}

/** 底ガラスバンドの共有テクスチャ (Issue #79)。遅延生成・null 安全。 */
export function getBaseGlassTexture(): Texture | null {
  if (!baseGlassTexture) {
    baseGlassTexture = createBaseGlassTexture()
  }
  return baseGlassTexture
}
