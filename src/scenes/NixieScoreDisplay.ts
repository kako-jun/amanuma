/**
 * ニキシー管スコア表示コンポーネント (Issue #109)。
 *
 * ニキシー管表示器を模した独立コンポーネント (台座なし、Issue #241):
 * - 合計スコア: 大きい管 6 桁 (右寄せ)。
 * - 差分: 今回の消し・連鎖の加点 `+N` を小さい管で下行左に出し、
 *   加点から数秒でフェードアウトする (窓の管理は純粋関数
 *   `src/game/scoreDisplay.ts` 側)。
 * - 経過時間: 小さい管で下行右に出す (正典形式 `M:SS.mmm`、Issue #236
 *   でリザルト情報ブロックと統一。桁ルールの根拠は
 *   `src/game/scoreDisplay.ts` の各整形関数が正典)。
 * - 右アンカー行のアンカー (Issue #258、Issue #266): スコア行は、
 *   グリフスロットの右端ではなくフィラメントコアの右端 (スロット幅の
 *   70/96、`NIXIE_DIGIT_FILAMENT_END_RATIO`) をユニットの右マージン線
 *   (`layout.width − padX`) へ一致させる。full の経過時間行と score の
 *   手数行は小さい行のため、#258 の右端揃えでは右端桁の中心がスコア行
 *   より右へ寄って見えるので、Issue #266 で右端桁の中心がスコア行と
 *   一致するよう左へずらす (中心揃え)。
 *   コアの内側余白はグリフ高さに比例するため、スロット右端アンカー
 *   では大きなスコア行ほどコアが左へ寄って見えた。
 * - 手数 (Issue #176): full ではスコア行左端の空きに小さい管で出し
 *   (右寄せスコアの左側)、対戦コンパクト表示では小表示行の右端
 *   (経過時間の席) に出す。手数のためにユニットの寸法は変えない
 *   (ユニット高さ自体は Issue #241 の台座撤去で小表示行の下端まで。
 *   レイアウト計算は `nixieUnitLayout` 側)。
 *   手数上限付き問題では `現在/上限` で出す。
 * - 台座・背後の板は無い (Issue #241): かつての台座写真とユニット
 *   背後の影は撤去し、グリフがゲーム背景の上に直接光る構図にする
 *   (ユーザーの指示「ニキシー管の木の台みたいな土台はいらない」
 *   「右上のスコアなどにまだ四角い枠が見えてる」)。
 * - ガラスの艶: 各行の上に Canvas 生成の縦グラデーション (ハイライト)
 *   を薄く重ねる。写真の質感を邪魔しないための単純な光の層であり、
 *   図形の代替ではない。
 * - 質感 (Issue #177、Issue #188 で再調整): 数字グリフの ColorMatrix
 *   利得は #188 の新原画 (読みやすさ優先で作り替え) では中立 (1.0) に
 *   戻したため実質無補正で、全行のグリフは内部時計 `nowMs` から
 *   決定的に求まる微かな明滅 (`nixieFlickerAt`) を桁ごとに位相を
 *   ずらして受ける。
 *   明滅は差分行のフェード alpha へ乗算で合成し、フェードは置き換えない。
 *   明滅は plain text フォールバック時にも同じく適用する
 *   (数字の濃さだけはアートワーク専用の処理)。ユニット背後の影は
 *   Issue #241 で撤去したため、フォールバック時にも敷かない。
 *
 * 数字はフォントではなく生成アートワークのスプライト
 * (`src/assets/nixie.ts`)。アートワークが読めていない場合は plain text
 * (Inter、Issue #83 までの表示と同じ流儀) へフォールバックし、
 * ゲームが壊れることはない (装飾レイヤーの契約)。
 *
 * 時刻の扱い: 壁時計 (Date) には依存せず、`update(deltaMS, running)` で
 * 渡されるフレーム時間だけを蓄積する。経過時間は `running` の間だけ
 * 進む (ポーズ中は止まる)。差分のフェード判定用の内部時計は常時進む。
 * 時刻はシーン層のランタイム状態として持ち GameState には入れない。
 * 例外はタイムアタック (Issue #108 / #148): そちらは表示モード
 * (`full`) とは独立に、`GameState.elapsedMs` が経過時間の正典であり、
 * 本表示器は `setElapsedMs` でその値に同期される。
 */
import {
  ColorMatrixFilter,
  Container,
  Graphics,
  Sprite,
  Text,
  Texture,
} from 'pixi.js'
import {
  deltaAfterGain,
  deltaAlphaAt,
  formatDeltaDigits,
  formatElapsedMs,
  formatMovesDigits,
  formatScoreDigits,
  isDeltaVisible,
  nixieDigitStrengthMatrix,
  nixieFilamentCoreCentreAlignmentShiftPx,
  nixieFilamentCoreRightCompensationPx,
  nixieFlickerAt,
  nixieMovesAvailableWidth,
  nixieMovesRowWidthPx,
  nixieRowFitScale,
  nixieUnitLayout,
  NIXIE_DOT_GLYPH_WIDTH_RATIO,
  NIXIE_GLYPH_ASPECT,
  NIXIE_GLYPH_GAP_RATIO,
  NIXIE_SLASH_GLYPH_WIDTH_RATIO,
  type NixieDisplayMode,
  type NixieUnitLayout,
  type ScoreDelta,
} from '../game/scoreDisplay'
import {
  getNixieColonTexture,
  getNixieDigitTextures,
  getNixieDotTexture,
  getNixiePlusTexture,
} from '../assets/nixie'
import { scoreDisplayFitScale } from './layout'
import { UI_TEXT_PRIMARY } from '../constants/colors'

/** 表示に使うテクスチャ一式 (テスト時の差し替え用に注入可能にする)。 */
export interface NixieTextureSet {
  digits: readonly (Texture | null)[]
  plus: Texture | null
  colon: Texture | null
  /**
   * `/` グリフ (Issue #176、手数の `現在/上限` 表示用)。生成アートワークの
   * 記号点は + と : のみのため、既定では Canvas 生成のフィラメント風
   * スラッシュ (艶テクスチャと同じ「コード生成の光の層」の流儀) を使う。
   * 未指定 / null の場合はスロット幅だけ確保して描かない。
   */
  slash?: Texture | null
  /**
   * `.` グリフ (Issue #228)。生成アートワークの派生点
   * (`nixie-dot.png`、コロンの下ドット)。未指定なら getter から取る。
   */
  dot?: Texture | null
}

export interface NixieScoreDisplayOptions {
  /** 表示モード (既定 'full')。 */
  mode?: NixieDisplayMode
  /** 一様スケール (既定 1)。対戦のコンパクト表示で縮小する。 */
  scale?: number
  /** プレイヤー識別色 (対戦用)。指定時はユニット下端に細い帯を引く。 */
  accentColor?: number | null
  /** テクスチャの差し替え (テスト用)。未指定なら `assets/nixie` の getter。 */
  textures?: NixieTextureSet
}

function defaultTextures(): NixieTextureSet {
  return {
    digits: getNixieDigitTextures(),
    plus: getNixiePlusTexture(),
    colon: getNixieColonTexture(),
    slash: getSlashTexture(),
    dot: getNixieDotTexture(),
  }
}

let slashTextureCache: Texture | null | undefined

/**
 * `/` グリフの Canvas 生成テクスチャ (Issue #176)。
 *
 * 生成アートワークにスラッシュ管は無いため、艶 (sheen) と同じく
 * Canvas で生成する光の層として用意する: オレンジのフィラメントを
 * 模したグロー付きの斜線。生成できない環境 (jsdom 等) では null を
 * 返し、その場合は GlyphRow がスロット幅だけ確保して描かない
 * (fallback 表示では Text が `/` をそのまま描くため表示は壊れない)。
 */
function getSlashTexture(): Texture | null {
  if (slashTextureCache !== undefined) return slashTextureCache
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 54
    canvas.height = 144
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      slashTextureCache = null
      return null
    }
    ctx.strokeStyle = 'rgb(255,154,60)'
    ctx.lineWidth = 9
    ctx.lineCap = 'round'
    ctx.shadowColor = 'rgba(255,122,26,0.9)'
    ctx.shadowBlur = 14
    ctx.beginPath()
    ctx.moveTo(12, 130)
    ctx.lineTo(42, 14)
    ctx.stroke()
    slashTextureCache = Texture.from(canvas)
  } catch {
    slashTextureCache = null
  }
  return slashTextureCache
}

/** 1 グリフの幅 [px]。`/` と `.` は細いグリフとして通常幅より細く描く (Issue #176 / #228)。 */
function glyphWidthPx(ch: string, glyphHeightPx: number): number {
  const full = glyphHeightPx * NIXIE_GLYPH_ASPECT
  if (ch === '/') return full * NIXIE_SLASH_GLYPH_WIDTH_RATIO
  if (ch === '.') return full * NIXIE_DOT_GLYPH_WIDTH_RATIO
  return full
}

let sheenTextureCache: Texture | null | undefined

/**
 * ガラス管の艶 (縦グラデーションのハイライト) テクスチャ。
 * Canvas 生成 (プレートのマスク類と同じ手法)。生成できない環境
 * (jsdom 等) では null を返し、艶なしで表示する。
 *
 * Issue #250 の監査: グリフから管の矩形が消えた後、この行全体の
 * 艶が単独で矩形として読めた (上端の硬い直線と左右端の段差)。
 * そのためグラデーションは上下左右すべての端で alpha 0 へ落ちる
 * 形にし、行幅いっぱいに伸ばしても輪郭が立たないようにした。
 * スプライトの配置と alpha (0.35 / 0.3) は変えていない。
 */
function getSheenTexture(): Texture | null {
  if (sheenTextureCache !== undefined) return sheenTextureCache
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 64
    canvas.height = 64
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      sheenTextureCache = null
      return null
    }
    const grad = ctx.createLinearGradient(0, 0, 0, 64)
    grad.addColorStop(0, 'rgba(255,255,255,0)')
    grad.addColorStop(0.18, 'rgba(255,255,255,0.5)')
    grad.addColorStop(0.45, 'rgba(255,255,255,0.12)')
    grad.addColorStop(0.75, 'rgba(255,255,255,0)')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, 64, 64)
    // 横方向の端落とし: destination-in で左右端へ向けて alpha を
    // 0 へ落とす (色は不問、alpha だけが効く)。
    const fade = ctx.createLinearGradient(0, 0, 64, 0)
    fade.addColorStop(0, 'rgba(0,0,0,0)')
    fade.addColorStop(0.12, 'rgba(0,0,0,1)')
    fade.addColorStop(0.88, 'rgba(0,0,0,1)')
    fade.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.globalCompositeOperation = 'destination-in'
    ctx.fillStyle = fade
    ctx.fillRect(0, 0, 64, 64)
    ctx.globalCompositeOperation = 'source-over'
    sheenTextureCache = Texture.from(canvas)
  } catch {
    sheenTextureCache = null
  }
  return sheenTextureCache
}

/** グリフ列 1 行分のスプライト管理 (プール再利用)。 */
class GlyphRow {
  readonly container = new Container()
  private sprites: Sprite[] = []
  private currentText = ''
  private currentGlyphHeight = 0
  /** 行全体の基礎 alpha (差分行のフェード値。スコア・時間行は 1)。 */
  private baseAlpha = 1
  /** 明滅の評価に使う表示器の蓄積時計 [ms] (`applyFlicker` で更新)。 */
  private flickerNowMs = 0
  /** 現在の行幅 [px]。 */
  width = 0

  constructor(private readonly textures: NixieTextureSet) {
    // 数字グリフの利得 (Issue #177 で導入、Issue #188 で中立化):
    // 行コンテナへ ColorMatrix を 1 つ掛ける。係数は純粋モジュール側の
    // 定数が正典で、現在は色・alpha とも 1.0 (新原画は補正不要)。
    // 再調整が必要になったら定数側だけを変える。
    const strength = new ColorMatrixFilter()
    strength.matrix = nixieDigitStrengthMatrix()
    this.container.filters = [strength]
  }

  private textureFor(ch: string): Texture | null {
    if (ch >= '0' && ch <= '9') {
      return this.textures.digits[ch.charCodeAt(0) - '0'.charCodeAt(0)] ?? null
    }
    if (ch === '+') return this.textures.plus
    if (ch === ':') return this.textures.colon
    if (ch === '/') return this.textures.slash ?? null
    if (ch === '.') return this.textures.dot ?? getNixieDotTexture()
    return null
  }

  /**
   * 行の文字列を設定する。グリフ高さ `glyphHeightPx` で左から並べる
   * (配置の原点は行の左上)。テクスチャが無いグリフは幅だけ確保して
   * 描かない (記号が欠けても桁位置がずれないようにするため)。
   */
  setText(text: string, glyphHeightPx: number): void {
    if (
      text === this.currentText &&
      glyphHeightPx === this.currentGlyphHeight &&
      this.sprites.length > 0
    ) {
      return
    }
    this.currentText = text
    this.currentGlyphHeight = glyphHeightPx
    const gap = glyphHeightPx * NIXIE_GLYPH_GAP_RATIO
    let x = 0
    for (let i = 0; i < text.length; i++) {
      let sprite = this.sprites[i]
      if (!sprite) {
        sprite = new Sprite()
        sprite.anchor.set(0, 0)
        this.sprites[i] = sprite
        this.container.addChild(sprite)
      }
      const tex = this.textureFor(text[i])
      if (tex) {
        sprite.texture = tex
        sprite.visible = true
      } else {
        sprite.visible = false
      }
      const glyphW = glyphWidthPx(text[i], glyphHeightPx)
      sprite.x = x
      sprite.y = 0
      sprite.width = glyphW
      sprite.height = glyphHeightPx
      x += glyphW + gap
    }
    for (let i = text.length; i < this.sprites.length; i++) {
      this.sprites[i].visible = false
    }
    this.width = text.length > 0 ? x - gap : 0
    this.applyAlphas()
  }

  /**
   * 行の基礎 alpha を設定する (差分行のフェード用)。明滅はこの値へ
   * 乗算で合成されるため、フェードの挙動は明滅に置き換わらない。
   */
  setAlpha(alpha: number): void {
    this.baseAlpha = Number.isFinite(alpha)
      ? Math.min(1, Math.max(0, alpha))
      : 0
    this.applyAlphas()
  }

  /**
   * 表示器の蓄積時計 `nowMs` で明滅を進める (Issue #177)。
   * 桁ごとに位相のずれた倍率を基礎 alpha へ掛け直すだけの処理で、
   * 行の文字列・配置には触れない。
   */
  applyFlicker(nowMs: number): void {
    this.flickerNowMs = nowMs
    this.applyAlphas()
  }

  /** 基礎 alpha × 桁ごとの明滅倍率を各スプライトへ反映する。 */
  private applyAlphas(): void {
    for (let i = 0; i < this.sprites.length; i++) {
      const value = this.baseAlpha * nixieFlickerAt(this.flickerNowMs, i)
      this.sprites[i].alpha = Math.min(1, Math.max(0, value))
    }
  }
}

/**
 * ニキシー管グリフ列 1 行の公開ラッパ (Issue #228)。
 *
 * リザルト情報ブロック (ResultInfoDisplay) のように、ユニット表示器
 * (`NixieScoreDisplay`) の外でニキシー管の数字列だけを同じ質感で
 * 並べたい表示が使う。桁ごとの明滅・グリフ幅 (`.` と `/` の細幅を
 * 含む) は表示器と同一の実装 (GlyphRow) をそのまま使う。
 */
export class NixieGlyphRow {
  private readonly row: GlyphRow
  constructor(textures?: NixieTextureSet) {
    this.row = new GlyphRow(textures ?? defaultTextures())
  }
  /** 行のコンテナ (左上原点)。 */
  get container(): Container {
    return this.row.container
  }
  /** 現在の行幅 [px]。 */
  get width(): number {
    return this.row.width
  }
  setText(text: string, glyphHeightPx: number): void {
    this.row.setText(text, glyphHeightPx)
  }
  setAlpha(alpha: number): void {
    this.row.setAlpha(alpha)
  }
  applyFlicker(nowMs: number): void {
    this.row.applyFlicker(nowMs)
  }
  /**
   * 行の表示に必要なグリフが全点揃っているか (フォールバック判定用、
   * Issue #228 レビュー修正)。
   *
   * 数字だけでなく、行の文字列が使う記号グリフ (`:` / `.`) も揃って
   * いなければ false を返す (数字だけ揃った状態で TIME を描くと
   * 区切りが無言で消えてしまうため)。`text` 省略時はリザルト情報
   * ブロックが使うグリフ一式 (数字 + `:` + `.`) を要求する。
   * `.` の解決は GlyphRow と同じく、注入テクスチャが未指定なら
   * 既定 getter へ委ねる。
   */
  static artworkReady(textures?: NixieTextureSet, text?: string): boolean {
    const set = textures ?? defaultTextures()
    if (!set.digits.every(t => t !== null)) return false
    const needsColon = text === undefined || text.includes(':')
    const needsDot = text === undefined || text.includes('.')
    if (needsColon && set.colon === null) return false
    if (needsDot && (set.dot ?? getNixieDotTexture()) === null) return false
    return true
  }
}

/**
 * ニキシー管スコア表示。原点はユニットの左上、寸法は
 * `nixieUnitLayout(scale, mode)` が返すとおり。
 */
export class NixieScoreDisplay extends Container {
  private readonly mode: NixieDisplayMode
  private readonly layout: NixieUnitLayout
  private readonly textures: NixieTextureSet
  /**
   * 帯フィット用の追加スケール (既定 1、{@link fitToBandHeight} で設定)。
   * コンストラクタの `scale` (レイアウト寸法そのもの) とは別に、描画側へ
   * 一様に掛ける係数で、`unitWidth` / `unitHeight` はこれを掛けた
   * 実効寸法を返す。
   */
  private fitScale = 1
  /** アートワーク表示か plain text フォールバックか。 */
  readonly renderMode: 'artwork' | 'fallback'

  private readonly scoreRow: GlyphRow | null
  private readonly deltaRow: GlyphRow | null
  private readonly movesRow: GlyphRow | null
  private readonly timeRow: GlyphRow | null
  private readonly scoreSheen: Sprite | null
  private readonly smallSheen: Sprite | null

  private readonly fallbackScore: Text | null
  private readonly fallbackDelta: Text | null
  private readonly fallbackMoves: Text | null
  private readonly fallbackTime: Text | null

  /** 内部時計 [ms] (差分のフェード判定用、常時進む)。 */
  private nowMs = 0
  /** 経過時間 [ms] (`running` の間だけ進む)。 */
  private elapsedMs = 0
  private scoreString = formatScoreDigits(0)
  private timeString = formatElapsedMs(0)
  private movesString = formatMovesDigits(0)
  private delta: ScoreDelta | null = null
  private deltaString: string | null = null
  /** 描画済み文字列のキャッシュ (再描画の要否判定用、reset で落とす)。 */
  private renderedScore: string | null = null
  private renderedTime: string | null = null
  private renderedMoves: string | null = null
  private renderedMovesAvailable: number | null | undefined = undefined
  private renderedDelta: string | null = null

  constructor(options: NixieScoreDisplayOptions = {}) {
    super()
    this.mode = options.mode ?? 'full'
    const scale = options.scale ?? 1
    this.layout = nixieUnitLayout(scale, this.mode)
    this.textures = options.textures ?? defaultTextures()
    // 数字 10 点が揃っているときだけアートワーク表示にする。1 点でも
    // 欠けたら plain text へ倒す (桁ごとに質感が違う表示にしない)。
    const artworkReady = this.textures.digits.every(t => t !== null)
    this.renderMode = artworkReady ? 'artwork' : 'fallback'

    // 台座・背後の影は Issue #241 で撤去済み: グリフは背景の上に
    // 直接置かれる (最背面に敷くものは無い)。
    // プレイヤー識別色の帯 (対戦用、DESIGN.md §2 の P1/P2 色)。
    // 帯はユニットの下端 (= 小表示行の下端、layout.height) に引く。
    if (options.accentColor != null) {
      const barH = Math.max(2, 3 * scale)
      const bar = new Graphics()
      bar
        .rect(0, this.layout.height - barH, this.layout.width, barH)
        .fill({ color: options.accentColor, alpha: 0.9 })
      this.addChild(bar)
    }

    if (this.renderMode === 'artwork') {
      this.scoreRow =
        this.layout.scoreRow !== null ? new GlyphRow(this.textures) : null
      this.deltaRow = this.mode !== 'time' ? new GlyphRow(this.textures) : null
      this.movesRow = this.mode !== 'time' ? new GlyphRow(this.textures) : null
      this.timeRow = this.mode !== 'score' ? new GlyphRow(this.textures) : null
      if (this.scoreRow && this.layout.scoreRow) {
        this.scoreRow.container.y = this.layout.scoreRow.y
        this.addChild(this.scoreRow.container)
      }
      if (this.deltaRow) {
        this.deltaRow.container.y = this.layout.smallRow.y
        this.addChild(this.deltaRow.container)
      }
      if (this.movesRow && this.layout.movesRow) {
        this.movesRow.container.y = this.layout.movesRow.y
        this.addChild(this.movesRow.container)
      }
      if (this.timeRow) {
        this.timeRow.container.y = this.layout.smallRow.y
        this.addChild(this.timeRow.container)
      }
      // ガラスの艶: スコア行と小表示行の上に薄く重ねる。
      const sheenTex = getSheenTexture()
      this.scoreSheen = sheenTex ? new Sprite(sheenTex) : null
      this.smallSheen = sheenTex ? new Sprite(sheenTex) : null
      if (this.scoreSheen) {
        this.scoreSheen.alpha = 0.35
        this.addChild(this.scoreSheen)
      }
      if (this.smallSheen) {
        this.smallSheen.alpha = 0.3
        this.addChild(this.smallSheen)
      }
      this.fallbackScore = null
      this.fallbackDelta = null
      this.fallbackMoves = null
      this.fallbackTime = null
    } else {
      this.scoreRow = null
      this.deltaRow = null
      this.movesRow = null
      this.timeRow = null
      this.scoreSheen = null
      this.smallSheen = null
      // plain text フォールバック (Issue #83 までの流儀: Inter)。
      const scoreSize = 24 * scale
      const smallSize = 14 * scale
      this.fallbackScore =
        this.mode !== 'time'
          ? new Text({
              text: `SCORE: 0`,
              style: {
                fontFamily: 'Inter, system-ui, sans-serif',
                fontSize: scoreSize,
                fontWeight: '700',
                fill: UI_TEXT_PRIMARY,
              },
            })
          : null
      if (this.fallbackScore) {
        this.fallbackScore.anchor.set(1, 0)
        this.fallbackScore.x = this.layout.width - this.layout.padX
        this.fallbackScore.y = this.layout.scoreRow?.y ?? 0
        this.addChild(this.fallbackScore)
      }
      this.fallbackDelta =
        this.mode !== 'time'
          ? new Text({
              text: '',
              style: {
                fontFamily: 'Inter, system-ui, sans-serif',
                fontSize: smallSize,
                fontWeight: '600',
                fill: UI_TEXT_PRIMARY,
              },
            })
          : null
      if (this.fallbackDelta) {
        this.fallbackDelta.x = this.layout.padX
        this.fallbackDelta.y = this.layout.smallRow.y
        this.addChild(this.fallbackDelta)
      }
      // 手数 (Issue #176): 配置は artwork と同じ規則 (full はスコア行
      // 左端の空き、score は小表示行の右寄せ — 経過時間の席)。
      // full では artwork の手数グリフ高さ (18 * scale) をフォント
      // サイズとして使い、スロット下端へ揃える (レビュー N2)。score
      // では movesRow == smallRow のため従来の小表示サイズを使う。
      const movesSize =
        this.mode === 'full' && this.layout.movesRow !== null
          ? this.layout.movesRow.height
          : smallSize
      this.fallbackMoves =
        this.mode !== 'time'
          ? new Text({
              text: this.movesString,
              style: {
                fontFamily: 'Inter, system-ui, sans-serif',
                fontSize: movesSize,
                fontWeight: '600',
                fill: UI_TEXT_PRIMARY,
              },
            })
          : null
      if (this.fallbackMoves) {
        if (this.mode === 'score') {
          this.fallbackMoves.anchor.set(1, 0)
          this.fallbackMoves.x = this.layout.width - this.layout.padX
          this.fallbackMoves.y = this.layout.smallRow.y
        } else {
          this.fallbackMoves.anchor.set(0, 0)
          this.fallbackMoves.x = this.layout.padX
          this.fallbackMoves.y = this.layout.movesRow?.y ?? 0
        }
        this.addChild(this.fallbackMoves)
      }
      this.fallbackTime =
        this.mode !== 'score'
          ? new Text({
              text: formatElapsedMs(0),
              style: {
                fontFamily: 'Inter, system-ui, sans-serif',
                fontSize: smallSize,
                fontWeight: '400',
                fill: UI_TEXT_PRIMARY,
              },
            })
          : null
      if (this.fallbackTime) {
        if (this.mode === 'time') {
          this.fallbackTime.anchor.set(0, 0)
          this.fallbackTime.x = this.layout.padX
        } else {
          this.fallbackTime.anchor.set(1, 0)
          this.fallbackTime.x = this.layout.width - this.layout.padX
        }
        this.fallbackTime.y = this.layout.smallRow.y
        this.addChild(this.fallbackTime)
      }
    }

    this.refreshScoreRow()
    this.refreshTimeRow()
    this.refreshMovesRow()
    this.refreshDeltaRow()
  }

  /**
   * 縦の帯 `bandHeightPx` にユニットが収まるよう追加スケールを
   * 設定する (シングルプレイ配置専用、Issue #109)。
   *
   * 係数は自然高さ (レイアウト寸法) から毎回導出するため、帯の
   * 異なる配置へ繰り返し呼んでも冪等で、帯が広ければ 1 (等倍) に
   * 戻る。対戦の表示器は固定スケールで構築され、本メソッドは
   * 呼ばれない。
   */
  fitToBandHeight(bandHeightPx: number): void {
    this.fitScale = scoreDisplayFitScale(this.layout.height, bandHeightPx)
    this.scale.set(this.fitScale)
  }

  /** ユニット幅 [px] (帯フィット適用後の実効寸法)。 */
  get unitWidth(): number {
    return this.layout.width * this.fitScale
  }

  /** ユニット高さ [px] (帯フィット適用後の実効寸法)。 */
  get unitHeight(): number {
    return this.layout.height * this.fitScale
  }

  /** 現在表示しているスコアの数字文字列 (テスト・観測用)。 */
  getScoreString(): string {
    return this.scoreString
  }

  /** 現在表示している経過時間の文字列 (テスト・観測用)。 */
  getTimeString(): string {
    return this.timeString
  }

  /** 現在表示している手数の文字列 (テスト・観測用、Issue #176)。 */
  getMovesString(): string {
    return this.movesString
  }

  /**
   * 手数を設定する (Issue #176、変化時のみ再描画)。
   *
   * 値の出所は PlayerBoard の手数 (ロック成立時にだけ増える単一の
   * 真実) であり、本表示器は数え直さない。シーン側はロック観測
   * (onPieceLocked) の時点で即座に、加えて毎フレームの追従でも
   * 本メソッドを呼ぶため、表示はロックしたその手で必ず進む
   * (1 手遅れは起きない)。`limit` は手数上限付き問題
   * (Issue #169 の scoreWithinMoves) のときだけ渡し、その場合は
   * `現在/上限` で表示する。
   */
  setMoves(moves: number, limit?: number | null): void {
    const next = formatMovesDigits(moves, limit)
    if (next === this.movesString) return
    this.movesString = next
    this.refreshMovesRow()
  }

  /** 現在表示している差分 (`+N`)。表示窓の外では null。 */
  getDeltaString(): string | null {
    return isDeltaVisible(this.delta, this.nowMs) ? this.deltaString : null
  }

  /** 蓄積した経過時間 [ms] (テスト・観測用)。 */
  getElapsedMs(): number {
    return this.elapsedMs
  }

  /**
   * 時計と差分をリセットする。シーンの初期化 (initWithState /
   * initWithStates) のたびに呼ばれる想定で、スコア文字列の再描画も
   * 強制する (同値の state 差し替えでも表示を出し直すため)。
   */
  reset(): void {
    this.elapsedMs = 0
    this.delta = null
    this.deltaString = null
    this.timeString = formatElapsedMs(0)
    this.movesString = formatMovesDigits(0)
    // 描画キャッシュだけを落とし、現在の論理値を出し直す。
    this.renderedScore = null
    this.renderedTime = null
    this.renderedMoves = null
    this.renderedMovesAvailable = undefined
    this.renderedDelta = null
    this.refreshScoreRow()
    this.refreshTimeRow()
    this.refreshMovesRow()
    this.refreshDeltaRow()
  }

  /** 合計スコアを設定する (変化時のみ再描画)。 */
  setScore(score: number): void {
    const next = formatScoreDigits(score)
    if (next === this.scoreString) return
    this.scoreString = next
    this.refreshScoreRow()
    // スコアが 7 桁以上へ伸びると full の手数スロットは狭くなる
    // (レビュー S1) ため、スコア変化時は手数行も再フィットする。
    this.refreshMovesRow()
  }

  /**
   * 経過時間を外部の正典値で設定する (Issue #108 タイムアタック用)。
   *
   * タイムアタックでは経過時間が結果そのものであり、`GameState` の
   * `elapsedMs` (PlayerBoard が加算し、codec で往復する) が正典になる。
   * その場合の時刻表示は内部時計ではなく本メソッドで毎フレーム同期し、
   * 呼び出し側は `update` の `running` を false にして内部時計側の
   * 加算を止める (二重加算防止)。Issue #148 でタイムアタックの表示
   * モードは `full` (スコア + 差分 + 経過時間) になったが、この時刻の
   * 駆動方式は表示モードとは独立に維持する。スコアアタックでは従来
   * 通り内部時計 (`update` の蓄積) が時刻を持つ。文字列が変わった
   * ときだけ再描画する。
   */
  setElapsedMs(ms: number): void {
    this.elapsedMs = Number.isFinite(ms) && ms > 0 ? ms : 0
    const next = formatElapsedMs(this.elapsedMs)
    if (next === this.timeString) return
    this.timeString = next
    this.refreshTimeRow()
  }

  /**
   * 加点を差分表示へ通知する。加点の計算は呼び出し側が
   * `scoreGainForClear(groups, chainLevel)` で行う (式の一本化、Issue #166)。
   */
  notifyGain(gain: number): void {
    const next = deltaAfterGain(this.delta, gain, this.nowMs)
    if (next === this.delta) return
    this.delta = next
    this.deltaString = next !== null ? formatDeltaDigits(next.value) : null
    this.refreshDeltaRow()
  }

  /**
   * 1 フレーム進める。
   *
   * @param deltaMS フレーム時間 [ms]。
   * @param running 経過時間を進めるか (プレイ中のみ true。ポーズ・
   *                終端では時計が止まる)。
   */
  update(deltaMS: number, running: boolean): void {
    if (!Number.isFinite(deltaMS) || deltaMS < 0) deltaMS = 0
    this.nowMs += deltaMS
    if (running) {
      this.elapsedMs += deltaMS
      const next = formatElapsedMs(this.elapsedMs)
      if (next !== this.timeString) {
        this.timeString = next
        this.refreshTimeRow()
      }
    }
    // 差分: 窓が切れたら行を消す。窓の内側では alpha を追従させる。
    if (this.delta !== null) {
      if (!isDeltaVisible(this.delta, this.nowMs)) {
        this.delta = null
        this.deltaString = null
        this.refreshDeltaRow()
      } else {
        const alpha = deltaAlphaAt(this.delta, this.nowMs)
        this.deltaRow?.setAlpha(alpha)
        if (this.fallbackDelta) this.fallbackDelta.alpha = alpha
      }
    }
    // ニキシー管らしい微かな明滅 (Issue #177、全行・描画だけの揺らぎ)。
    // 時刻はこの表示器の蓄積時計 nowMs (壁時計・乱数は使わない)。
    // 差分行では基礎 alpha (= フェード値) へ乗算で合成され、フェードの
    // 窓・立ち上がり・消え際は従来どおりに保たれる。
    this.scoreRow?.applyFlicker(this.nowMs)
    this.deltaRow?.applyFlicker(this.nowMs)
    this.movesRow?.applyFlicker(this.nowMs)
    this.timeRow?.applyFlicker(this.nowMs)
    // plain text フォールバックも同じ明滅を受ける (行 = 1 グリフ扱いで
    // 桁位置に相当する添字を渡し、ユニット内での位相の並びを揃える)。
    if (this.fallbackScore) {
      this.fallbackScore.alpha = Math.min(1, nixieFlickerAt(this.nowMs, 0))
    }
    if (this.fallbackTime) {
      this.fallbackTime.alpha = Math.min(1, nixieFlickerAt(this.nowMs, 2))
    }
    if (this.fallbackMoves) {
      this.fallbackMoves.alpha = Math.min(1, nixieFlickerAt(this.nowMs, 3))
    }
    if (this.fallbackDelta && this.delta !== null) {
      const fade = deltaAlphaAt(this.delta, this.nowMs)
      this.fallbackDelta.alpha = Math.min(
        1,
        fade * nixieFlickerAt(this.nowMs, 1)
      )
    }
  }

  private refreshScoreRow(): void {
    // フォールバック行も構築・再描画の時点でフレーム経路 (update) と
    // 同じ明滅を合成する (最初の update 前の 1 フレーム目から揃える)。
    if (this.fallbackScore) {
      this.fallbackScore.alpha = Math.min(1, nixieFlickerAt(this.nowMs, 0))
    }
    if (this.renderedScore === this.scoreString) return
    this.renderedScore = this.scoreString
    if (this.scoreRow && this.layout.scoreRow) {
      this.scoreRow.setText(this.scoreString, this.layout.scoreRow.height)
      // 右アンカーはスロット右端ではなくフィラメントコアの右端で
      // 揃える (Issue #258): 補正量だけ右へずらし、コア右端を
      // layout.width − padX へ一致させる。艶 (scoreSheen) はこの
      // container.x へ追従するため、行と一緒にずれる。
      this.scoreRow.container.x =
        this.layout.width -
        this.layout.padX -
        this.scoreRow.width +
        nixieFilamentCoreRightCompensationPx(
          this.scoreString,
          this.layout.scoreRow.height
        )
      if (this.scoreSheen) {
        this.scoreSheen.x = this.scoreRow.container.x
        this.scoreSheen.y = this.layout.scoreRow.y
        this.scoreSheen.width = this.scoreRow.width
        this.scoreSheen.height = this.layout.scoreRow.height
      }
    }
    if (this.fallbackScore) {
      this.fallbackScore.text = `SCORE: ${Number(this.scoreString)}`
    }
  }

  private refreshDeltaRow(): void {
    const text = this.deltaString ?? ''
    if (this.renderedDelta !== text) {
      this.renderedDelta = text
      if (this.deltaRow) {
        this.deltaRow.setText(text, this.layout.smallRow.height)
        this.deltaRow.container.x = this.layout.padX
      }
      if (this.fallbackDelta) {
        this.fallbackDelta.text = text
      }
    }
    const alpha = this.delta !== null ? deltaAlphaAt(this.delta, this.nowMs) : 0
    this.deltaRow?.setAlpha(alpha)
    // 通知経路でもフレーム経路 (update) と同じ合成にする: 明滅は表示器の
    // 現在の蓄積時計で評価し直し (前フレームの位相で 1 フレーム stale に
    // しない)、フォールバック差分にもフェード × 明滅を同じく掛ける。
    this.deltaRow?.applyFlicker(this.nowMs)
    if (this.fallbackDelta) {
      this.fallbackDelta.alpha = Math.min(
        1,
        alpha * nixieFlickerAt(this.nowMs, 1)
      )
    }
    this.refreshSmallSheen()
  }

  /**
   * 手数行の配置 (Issue #176): full はスコア行左端の空きへ左寄せ
   * (小さい管、スコア行の下端揃え — 位置と高さは layout.movesRow)、
   * score (対戦コンパクト) は小表示行の右端へ右寄せに置く。
   *
   * 桁が伸びて自然幅がスロット幅を超えたら、文字列は切り捨てず
   * グリフを一様に縮小してスロットへ収める (フィット計算は純粋関数
   * `nixieRowFitScale`)。スロット幅は full では現在のスコア文字列に
   * 応じた実効幅 (`nixieMovesAvailableWidth`、レビュー S1: 7 桁以上の
   * スコアでは右アンカーのスコア行が左へ伸びた分だけ狭くなる)、
   * score では layout の基準値。縮小時は下端揃えを保つよう行の y を
   * 下げる。自然に収まる文字列はスケール 1 で従来どおり描く。
   * フォールバック text も同じフィットを同じスロット幅へ適用する。
   * 幾何の共有範囲: full ではフォールバックも手数グリフ高さを
   * フォントサイズとしスロット下端へ揃える (レビュー N2) が、
   * score では movesRow == smallRow のため小表示行の従来配置を保つ。
   */
  private refreshMovesRow(): void {
    // スコア行・時間行と同じく、フォールバック手数行も再描画の時点で
    // 明滅を合成する (update のフォールバック手数行と同じ添字 3)。
    if (this.fallbackMoves) {
      this.fallbackMoves.alpha = Math.min(1, nixieFlickerAt(this.nowMs, 3))
    }
    const available = nixieMovesAvailableWidth(
      this.layout,
      this.mode,
      this.scoreString
    )
    if (
      this.renderedMoves === this.movesString &&
      this.renderedMovesAvailable === available
    ) {
      return
    }
    this.renderedMoves = this.movesString
    this.renderedMovesAvailable = available
    if (this.movesRow && this.layout.movesRow) {
      const designedHeight = this.layout.movesRow.height
      const naturalWidth = nixieMovesRowWidthPx(
        this.movesString,
        designedHeight
      )
      const fit =
        available !== null ? nixieRowFitScale(naturalWidth, available) : 1
      const glyphHeight = designedHeight * fit
      this.movesRow.setText(this.movesString, glyphHeight)
      // 下端揃え: 縮小した分だけ行の上端を下げる。
      this.movesRow.container.y =
        this.layout.movesRow.y + (designedHeight - glyphHeight)
      this.movesRow.container.x =
        this.mode === 'score'
          ? // score モードの手数行は右アンカー: まずフィラメントコアの
            // 右端で揃え (Issue #258)、さらに小さい行の右端桁の中心が
            // スコア行の右端桁の中心と一致するよう左へずらす
            // (Issue #266、#258 の右端揃えを置き換える中心揃え)。
            // 補正には setText で実際に使ったフィット後のグリフ高さを
            // 両方の計算に使う。
            this.layout.width -
            this.layout.padX -
            this.movesRow.width +
            nixieFilamentCoreRightCompensationPx(
              this.movesString,
              glyphHeight
            ) -
            nixieFilamentCoreCentreAlignmentShiftPx(
              this.layout.scoreRow?.height ?? glyphHeight,
              glyphHeight
            )
          : this.layout.padX
    }
    if (this.fallbackMoves) {
      this.fallbackMoves.text = this.movesString
      // 自然寸法を測り直してから、artwork と同じフィットを掛ける。
      // 計測できない環境 (jsdom 等、Canvas 未実装) では等倍に倒す
      // (装飾レイヤーは表示計測の失敗で壊れない、という契約)。
      this.fallbackMoves.scale.set(1)
      let naturalWidth = 0
      let naturalHeight = 0
      try {
        naturalWidth = this.fallbackMoves.width
        naturalHeight = this.fallbackMoves.height
      } catch {
        naturalWidth = 0
        naturalHeight = 0
      }
      const fit =
        available !== null ? nixieRowFitScale(naturalWidth, available) : 1
      this.fallbackMoves.scale.set(fit)
      if (this.mode === 'full' && this.layout.movesRow !== null) {
        // スロット下端揃え (レビュー N2): フィット後も text 自身の
        // 自然な下端ではなく、スロット (movesRow) の下端に合わせる。
        const slotBottom =
          this.layout.movesRow.y + this.layout.movesRow.height
        this.fallbackMoves.y = slotBottom - naturalHeight * fit
      } else {
        const baseY =
          this.mode === 'score'
            ? this.layout.smallRow.y
            : (this.layout.movesRow?.y ?? this.layout.smallRow.y)
        // 下端揃え: 縮小した分だけ text の上端を下げる。
        this.fallbackMoves.y = baseY + naturalHeight * (1 - fit)
      }
    }
    this.refreshSmallSheen()
  }

  private refreshTimeRow(): void {
    // スコア行と同じく、フォールバック時間行も再描画の時点で明滅を
    // 合成する (update のフォールバック時間行と同じ添字 2)。
    if (this.fallbackTime) {
      this.fallbackTime.alpha = Math.min(1, nixieFlickerAt(this.nowMs, 2))
    }
    if (this.renderedTime === this.timeString) return
    this.renderedTime = this.timeString
    if (this.timeRow) {
      this.timeRow.setText(this.timeString, this.layout.smallRow.height)
      // 'time' モードは左アンカー (設計通り、Issue #258 でも不変)。
      // それ以外 (full) は右アンカーで、まずフィラメントコアの右端を
      // layout.width − padX へ一致させ (Issue #258)、さらに小さい行の
      // 右端桁の中心がスコア行の右端桁の中心と一致するよう左へずらす
      // (Issue #266、#258 の右端揃えを置き換える中心揃え)。
      this.timeRow.container.x =
        this.mode === 'time'
          ? this.layout.padX
          : this.layout.width -
            this.layout.padX -
            this.timeRow.width +
            nixieFilamentCoreRightCompensationPx(
              this.timeString,
              this.layout.smallRow.height
            ) -
            nixieFilamentCoreCentreAlignmentShiftPx(
              this.layout.scoreRow?.height ?? this.layout.smallRow.height,
              this.layout.smallRow.height
            )
    }
    if (this.fallbackTime) {
      // フォールバック (アートワーク読み込み失敗時のエラーパス) では
      // Pixi Text への text 代入のたびにキャンバスが再ラスタライズ
      // され、ミリ秒精度の時間文字列は毎フレーム近く変わるため
      // 再ラスタライズも毎フレーム近く起きる (Issue #236 以前は
      // 秒単位でしか変わらなかった)。対象は単一の小さい Text 1 個
      // だけなので、このコストは許容する。通常のアートワーク経路は
      // 事前レンダリング済みグリフテクスチャの再配置のみで、
      // テクスチャの再生成は一切起きない。
      this.fallbackTime.text = this.timeString
    }
    this.refreshSmallSheen()
  }

  /** 小表示行の艶は差分と経過時間の両方を覆う位置に置く。 */
  private refreshSmallSheen(): void {
    if (!this.smallSheen) return
    const left = this.layout.padX
    const right = this.layout.width - this.layout.padX
    this.smallSheen.x = left
    this.smallSheen.y = this.layout.smallRow.y
    this.smallSheen.width = Math.max(0, right - left)
    this.smallSheen.height = this.layout.smallRow.height
  }
}
