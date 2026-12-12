/**
 * ニキシー管スコア表示コンポーネント (Issue #109)。
 *
 * 机の上に置かれたニキシー管表示器を模した独立コンポーネント:
 * - 合計スコア: 大きい管 6 桁 (右寄せ)。
 * - 差分: 今回の消し・連鎖の加点 `+N` を小さい管で下行左に出し、
 *   加点から数秒でフェードアウトする (窓の管理は純粋関数
 *   `src/game/scoreDisplay.ts` 側)。
 * - 経過時間: 小さい管で下行右に出す (`MM:SS`、1 時間以上は `H:MM:SS`)。
 * - 台座: 真鍮天板 + ウォールナットの台座写真を下に敷き、管の足元を
 *   食い込ませて「台座に管が立っている」構図にする。
 * - ガラスの艶: 各行の上に Canvas 生成の縦グラデーション (ハイライト)
 *   を薄く重ねる。写真の質感を邪魔しないための単純な光の層であり、
 *   図形の代替ではない。
 * - 質感 (Issue #177): 数字グリフは描画時に ColorMatrix の利得で濃くし
 *   (原画は再生成しない)、ユニットの背後に Canvas 生成のフェザー付き
 *   グラデーションで柔らかい黒い影を敷き (外周で alpha 0、硬い縁の板は
 *   作らない)、全行のグリフは内部時計 `nowMs` から決定的に求まる
 *   微かな明滅 (`nixieFlickerAt`) を桁ごとに位相をずらして受ける。
 *   明滅は差分行のフェード alpha へ乗算で合成し、フェードは置き換えない。
 *   影と明滅は plain text フォールバック時にも同じく適用する
 *   (数字の濃さだけはアートワーク専用の処理)。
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
  formatElapsedMs,
  formatScoreDigits,
  isDeltaVisible,
  nixieDigitStrengthMatrix,
  nixieFlickerAt,
  nixieShadowRect,
  nixieUnitLayout,
  NIXIE_GLYPH_ASPECT,
  NIXIE_GLYPH_GAP_RATIO,
  NIXIE_SHADOW_FEATHER_RATIO,
  NIXIE_SHADOW_PEAK_ALPHA,
  type NixieDisplayMode,
  type NixieUnitLayout,
  type ScoreDelta,
} from '../game/scoreDisplay'
import {
  getNixieBaseTexture,
  getNixieColonTexture,
  getNixieDigitTextures,
  getNixiePlusTexture,
} from '../assets/nixie'
import { scoreDisplayFitScale } from './layout'
import { UI_TEXT_PRIMARY } from '../constants/colors'

/** 表示に使うテクスチャ一式 (テスト時の差し替え用に注入可能にする)。 */
export interface NixieTextureSet {
  digits: readonly (Texture | null)[]
  plus: Texture | null
  colon: Texture | null
  base: Texture | null
}

export interface NixieScoreDisplayOptions {
  /** 表示モード (既定 'full')。 */
  mode?: NixieDisplayMode
  /** 一様スケール (既定 1)。対戦のコンパクト表示で縮小する。 */
  scale?: number
  /** プレイヤー識別色 (対戦用)。指定時は台座下端に細い帯を引く。 */
  accentColor?: number | null
  /** テクスチャの差し替え (テスト用)。未指定なら `assets/nixie` の getter。 */
  textures?: NixieTextureSet
}

function defaultTextures(): NixieTextureSet {
  return {
    digits: getNixieDigitTextures(),
    plus: getNixiePlusTexture(),
    colon: getNixieColonTexture(),
    base: getNixieBaseTexture(),
  }
}

let sheenTextureCache: Texture | null | undefined

/**
 * ガラス管の艶 (縦グラデーションのハイライト) テクスチャ。
 * Canvas 生成 (プレートのマスク類と同じ手法)。生成できない環境
 * (jsdom 等) では null を返し、艶なしで表示する。
 */
function getSheenTexture(): Texture | null {
  if (sheenTextureCache !== undefined) return sheenTextureCache
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 4
    canvas.height = 64
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      sheenTextureCache = null
      return null
    }
    const grad = ctx.createLinearGradient(0, 0, 0, 64)
    grad.addColorStop(0, 'rgba(255,255,255,0.5)')
    grad.addColorStop(0.35, 'rgba(255,255,255,0.12)')
    grad.addColorStop(0.7, 'rgba(255,255,255,0)')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, 4, 64)
    sheenTextureCache = Texture.from(canvas)
  } catch {
    sheenTextureCache = null
  }
  return sheenTextureCache
}

let shadowTextureCache: Texture | null | undefined

/** 影テクスチャのキャンバス寸法 (スプライト側で影の矩形へ引き伸ばす)。 */
const SHADOW_TEXTURE_WIDTH = 192
const SHADOW_TEXTURE_HEIGHT = 96

/**
 * ユニット背後の柔らかい黒い影テクスチャ (Issue #177)。
 *
 * Canvas 生成 (プレートのフェザーマスクと同じ手法): 全面を黒で塗り、
 * 四辺から `destination-out` の線形グラデーションで alpha を削る。
 * これにより alpha は外周の全辺で 0 に達し、内側へ向けて滑らかに
 * 立ち上がる — 硬い縁の黒い矩形にはならない。生成できない環境
 * (jsdom 等) では null を返し、影なしで表示する (装飾の契約)。
 */
function getShadowTexture(): Texture | null {
  if (shadowTextureCache !== undefined) return shadowTextureCache
  try {
    const canvas = document.createElement('canvas')
    canvas.width = SHADOW_TEXTURE_WIDTH
    canvas.height = SHADOW_TEXTURE_HEIGHT
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      shadowTextureCache = null
      return null
    }
    ctx.fillStyle = 'rgb(0,0,0)'
    ctx.fillRect(0, 0, SHADOW_TEXTURE_WIDTH, SHADOW_TEXTURE_HEIGHT)
    ctx.globalCompositeOperation = 'destination-out'
    const fadeX = SHADOW_TEXTURE_WIDTH * NIXIE_SHADOW_FEATHER_RATIO
    const fadeY = SHADOW_TEXTURE_HEIGHT * NIXIE_SHADOW_FEATHER_RATIO
    const edges: [number, number, number, number][] = [
      [0, 0, fadeX, 0], // 左
      [SHADOW_TEXTURE_WIDTH, 0, SHADOW_TEXTURE_WIDTH - fadeX, 0], // 右
      [0, 0, 0, fadeY], // 上
      [0, SHADOW_TEXTURE_HEIGHT, 0, SHADOW_TEXTURE_HEIGHT - fadeY], // 下
    ]
    for (const [x0, y0, x1, y1] of edges) {
      const grad = ctx.createLinearGradient(x0, y0, x1, y1)
      grad.addColorStop(0, 'rgba(0,0,0,1)')
      grad.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, SHADOW_TEXTURE_WIDTH, SHADOW_TEXTURE_HEIGHT)
    }
    shadowTextureCache = Texture.from(canvas)
  } catch {
    shadowTextureCache = null
  }
  return shadowTextureCache
}

/** グリフ列 1 行分のスプライト管理 (プール再利用)。 */
class GlyphRow {
  readonly container = new Container()
  private sprites: Sprite[] = []
  private currentText = ''
  /** 行全体の基礎 alpha (差分行のフェード値。スコア・時間行は 1)。 */
  private baseAlpha = 1
  /** 明滅の評価に使う表示器の蓄積時計 [ms] (`applyFlicker` で更新)。 */
  private flickerNowMs = 0
  /** 現在の行幅 [px]。 */
  width = 0

  constructor(private readonly textures: NixieTextureSet) {
    // 数字をはっきり濃くする (Issue #177): 行コンテナへ ColorMatrix の
    // 利得を 1 つ掛ける。グリフ原画 (生成 PNG) は再生成せず、描画時の
    // 処理だけで済ませる。係数は純粋モジュール側の定数が正典。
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
    return null
  }

  /**
   * 行の文字列を設定する。グリフ高さ `glyphHeightPx` で左から並べる
   * (配置の原点は行の左上)。テクスチャが無いグリフは幅だけ確保して
   * 描かない (記号が欠けても桁位置がずれないようにするため)。
   */
  setText(text: string, glyphHeightPx: number): void {
    if (text === this.currentText && this.sprites.length > 0) return
    this.currentText = text
    const glyphW = glyphHeightPx * NIXIE_GLYPH_ASPECT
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
  private readonly timeRow: GlyphRow | null
  private readonly scoreSheen: Sprite | null
  private readonly smallSheen: Sprite | null

  private readonly fallbackScore: Text | null
  private readonly fallbackDelta: Text | null
  private readonly fallbackTime: Text | null

  /** 内部時計 [ms] (差分のフェード判定用、常時進む)。 */
  private nowMs = 0
  /** 経過時間 [ms] (`running` の間だけ進む)。 */
  private elapsedMs = 0
  private scoreString = formatScoreDigits(0)
  private timeString = formatElapsedMs(0)
  private delta: ScoreDelta | null = null
  private deltaString: string | null = null
  /** 描画済み文字列のキャッシュ (再描画の要否判定用、reset で落とす)。 */
  private renderedScore: string | null = null
  private renderedTime: string | null = null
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

    // 柔らかい黒い影 (Issue #177): 全ユニット共通で最背面に敷く。
    // 台座より先に addChild して背後に回す。テクスチャの外周で alpha が
    // 0 に落ちるため、ユニットより大きく広げても硬い縁は見えない。
    const shadowTex = getShadowTexture()
    if (shadowTex) {
      const rect = nixieShadowRect(this.layout)
      const shadow = new Sprite(shadowTex)
      shadow.x = rect.x
      shadow.y = rect.y
      shadow.width = rect.width
      shadow.height = rect.height
      shadow.alpha = NIXIE_SHADOW_PEAK_ALPHA
      this.addChild(shadow)
    }

    // 台座写真は両モード共通 (数字が欠けても台座だけは敷ける)。
    if (this.textures.base) {
      const baseSprite = new Sprite(this.textures.base)
      baseSprite.x = 0
      baseSprite.y = this.layout.base.y
      baseSprite.width = this.layout.width
      baseSprite.height = this.layout.base.height
      this.addChild(baseSprite)
    }
    // プレイヤー識別色の帯 (対戦用、DESIGN.md §2 の P1/P2 色)。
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
      this.timeRow = this.mode !== 'score' ? new GlyphRow(this.textures) : null
      if (this.scoreRow && this.layout.scoreRow) {
        this.scoreRow.container.y = this.layout.scoreRow.y
        this.addChild(this.scoreRow.container)
      }
      if (this.deltaRow) {
        this.deltaRow.container.y = this.layout.smallRow.y
        this.addChild(this.deltaRow.container)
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
      this.fallbackTime = null
    } else {
      this.scoreRow = null
      this.deltaRow = null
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
    // 描画キャッシュだけを落とし、現在の論理値を出し直す。
    this.renderedScore = null
    this.renderedTime = null
    this.renderedDelta = null
    this.refreshScoreRow()
    this.refreshTimeRow()
    this.refreshDeltaRow()
  }

  /** 合計スコアを設定する (変化時のみ再描画)。 */
  setScore(score: number): void {
    const next = formatScoreDigits(score)
    if (next === this.scoreString) return
    this.scoreString = next
    this.refreshScoreRow()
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
    this.deltaString = next !== null ? `+${next.value}` : null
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
    this.timeRow?.applyFlicker(this.nowMs)
    // plain text フォールバックも同じ明滅を受ける (行 = 1 グリフ扱いで
    // 桁位置に相当する添字を渡し、ユニット内での位相の並びを揃える)。
    if (this.fallbackScore) {
      this.fallbackScore.alpha = Math.min(1, nixieFlickerAt(this.nowMs, 0))
    }
    if (this.fallbackTime) {
      this.fallbackTime.alpha = Math.min(1, nixieFlickerAt(this.nowMs, 2))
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
      this.scoreRow.container.x =
        this.layout.width - this.layout.padX - this.scoreRow.width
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
      this.timeRow.container.x =
        this.mode === 'time'
          ? this.layout.padX
          : this.layout.width - this.layout.padX - this.timeRow.width
    }
    if (this.fallbackTime) {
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
