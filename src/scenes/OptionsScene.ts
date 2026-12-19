/**
 * 設定 (オプション) 画面 (Issue #85、Issue #183 で言語行を追加)。
 *
 * ゲーム画面右上の MuteButton の「ON」が何の切替か分かりにくいという
 * 指摘を受け、タイトルから開ける設定画面として新設した。
 * Issue #134 で右上の MuteButton オーバーレイ自体が撤去され、サウンドの
 * ON/OFF を切り替える見える UI は本画面のサウンド行が唯一になった
 * (他に M キーのショートカットが同じ状態を切り替える)。
 * プレイヤーが変更できる設定はサウンドのミュート
 * (SoundManager が保持し、`amanuma:muted` に永続化する) と
 * 言語 (Issue #183、`src/lib/language.ts` が `amanuma:lang` に
 * 永続化する) の 2 つである。言語はタイトル画面メイン段の
 * メニュー画像セットに加え、Issue #203 で本画面を含む各 UI の
 * 文字列 (辞書 `src/lib/i18n.ts`) にも効く。
 * 言語行のラベルは切り替え前の言語でも探せるよう常に日英併記
 * (`言語 / Language：日本語` / `言語 / Language: English`) とし、
 * 現在の選択を末尾に示す。
 *
 * デザインは TitleScene と同じ言語 (DESIGN.md「凝っているがシンプル」):
 * - 全面に環境写真プレート + 紺グレード (α0.28) で可読性確保。
 * - 見出し「設定」は専用の画面見出し画像 (Issue #257:
 *   settings-heading-en.png、リザルト見出しと同じ見出し系統の
 *   画像アート) で出す。説明文は足さない。
 * - 設定行は素のテキスト (枠なし) だが、サイズは Issue #228 で
 *   タイトルメイン段と同一 (OPERABLE_FONT_SIZE_PX) に統一した。
 *   スタイルは clickableStyle.ts の共有スタイル (Issue #198:
 *   タイトルメニュー画像と同じ書体・白・シアングロー)。
 *   「もどる」行だけはユーザーの例外指定で BackButton 扱い (20px)
 *   のまま。hover でグロー強化 + 下線、タップ判定は行全体。
 * - 配置は Issue #224: 設定行 (サウンド / 言語) は右下スタック、
 *   「もどる」行だけは全画面共通の例外として左上。見出しは表示
 *   要素のため従来位置のまま。設定行のラベルは Issue #272 で
 *   右端固定アンカー (右端 = rowsRightX) に改定した (旧来の
 *   バンド左端固定は英語ラベルの短さぶん右端が大きく引っ込み、
 *   「右寄せになっていない」と読めたため。TitleScene 選択段と
 *   同じ改定)。
 *
 * 状態は持たない: 表示は SoundManager / 言語設定の現在値だけから描き、
 * 変化は `SoundManager.onMuteChange` / `onLanguageChange` で受けて
 * 即再描画する (M キー等、本画面の外からの切替にも同じ通知で追随する)。
 *
 * キーボード: `cancel` (Esc) → もどる、`confirm` (Enter / Space) →
 * サウンド切替 (従来通り)。設定行が 2 行になったため、タイトル画面の
 * メイン段と同じ「数字キーが行を直接指す」流儀 (カーソル選択は持たない)
 * で `select1` (1) → サウンド切替、`select2` (2) → 言語切替も割り当てる
 * (Issue #183)。ポインタ (マウス / タッチ) が主経路であることは従来通り。
 */
import {
  Container,
  Graphics,
  Rectangle,
  Sprite,
  Text,
  type TextStyle,
} from 'pixi.js'
import type { KeyboardCommand, KeyboardManager } from '../input/KeyboardManager'
import { UI_BG, UI_SECONDARY, UI_TEXT_PRIMARY } from '../constants/colors'
import {
  clickableHoverTextStyle,
  clickableTextStyle,
  OPERABLE_FONT_SIZE_PX,
} from './clickableStyle'
import { getEnvTexture, getSettingsHeadingTexture } from '../assets/plates'
import type { SoundManager } from '../audio/SoundManager'
import {
  getLanguage,
  onLanguageChange,
  setLanguage,
  type Language,
} from '../lib/language'
import { t } from '../lib/i18n'
import {
  BACK_BUTTON_ROW_HEIGHT_PX,
  VIEW_H,
  VIEW_W,
  coverScaleForView,
  optionsLayout,
  rowHitWidthPx,
  type LayoutMode,
  type OptionsLayout,
} from './layout'

export interface OptionsSceneOptions {
  /** タイトルへ戻る通知。 */
  onBack: () => void
  /**
   * 任意の SoundManager 注入。
   * null の場合はサウンド行を ON 表示のままにし、切替は no-op
   * (既存シーンの null 許容の流儀に合わせる)。
   */
  soundManager?: SoundManager | null
}

interface RowEntry {
  text: Text
  hitArea: Rectangle
  centerY: number
  /** タップ判定の幅 [px] (行バンドの幅、Issue #224)。 */
  hitWidth: number
  /** 左上の「もどる」行かどうか (Issue #224)。 */
  isBack: boolean
  /** 言語行かどうか (Issue #252 の portrait 例外の判定に使う)。 */
  isLanguage: boolean
}

// 行スタイルは clickableStyle.ts の共有スタイル (Issue #198:
// タイトルメニュー画像と同じ書体・白・シアングロー)。サイズは
// Issue #228 でメイン段と同一の OPERABLE_FONT_SIZE_PX に統一した。
// ただし「もどる」行だけはユーザーの例外指定 (BackButton 扱い、
// 20px) のまま据え置くため、別のスタイル対を持つ。
const rowBaseStyle = clickableTextStyle(OPERABLE_FONT_SIZE_PX)
const rowHoverStyle = clickableHoverTextStyle(OPERABLE_FONT_SIZE_PX)
const backRowBaseStyle = clickableTextStyle(20)
const backRowHoverStyle = clickableHoverTextStyle(20)

/**
 * サウンド行のタップ判定幅の下限 [px] (Issue #256、Issue #340 で下限化)。
 *
 * 導出 (Noto Sans CJK Bold、50px の実測幅): Issue #256 の区切り統一で
 * ja の最長ラベル「サウンド：OFF」は旧「サウンド OFF」の 308.3px から
 * 347.0px へ伸び、従来の判定幅 340px をはみ出した (en「SOUND: OFF」
 * 304.9px、ja「サウンド：ON」326.0px は従来幅でも収まる)。
 * 実測最大 347.0px を覆う最小の 10px 単位として 350px とする。
 * Issue #272 でラベルは右端固定アンカーになったが、判定帯は
 * 従来と同じ矩形 (rowsRightX から左へ張る) のままであり、
 * 本幅はその帯の幅の下限として引き続き意味を持つ (rowsRightX 自体は
 * 変えない)。
 * Issue #340: 実際の判定幅は `rowHitWidthPx(本値, 実測最大表示幅)`
 * で決める (#337 の原則の全画面適用)。最長ラベルとの余裕が +3.0px
 * しかなく、フォント差・計測環境差で逆転しうるため、実測最大幅を
 * max() へ渡す形にした。適用方式は実測記録ベース (後述の
 * SOUND_ROW_MAX_DISPLAY_WIDTH_PX のコメント参照)。なお
 * en「SOUND: ON」は Issue #340 で実測 283.8px (本番ビルド +
 * ヘッドレス Chrome の Canvas 計測、#318 と同じ手法) であり、
 * OFF (304.9px) より短い。
 */
const SOUND_ROW_HIT_WIDTH_PX = 350

/**
 * 言語行のタップ判定幅の下限 [px] (landscape、Issue #183 / #228、
 * Issue #340 で下限化)。実際の判定幅はサウンド行と同じく
 * `rowHitWidthPx(本値, 実測最大表示幅)` で決める。
 */
const LANGUAGE_ROW_HIT_WIDTH_PX = 640

/**
 * 設定行の実測最大表示幅 [px] (Issue #340)。
 *
 * #337 の原則 (判定幅 = max(下限, 実効表示幅)) の実効表示幅として
 * max() へ渡す値。サウンド行は全状態・全言語の最大である
 * ja「サウンド：OFF」347.0px (上記 #256 の実測。en「SOUND: ON」は
 * Issue #340 で 283.8px と実測し、OFF 系が最大であることを確認)。
 * 言語行 landscape は en「言語 / Language: English」589.6px
 * (#252 の実測、Issue #340 の再計測では 589.7px)、portrait (34px)
 * は同ラベル 401.0px (#252 の実測、Issue #340 の再計測でも 401.0px)。
 *
 * 方式の選択 (Issue #340): 当初は実物の `Text.width` を実行時に
 * 読む方式 (タイトル画像行の #337 と同じ流儀) で実装したが、
 * jsdom テスト環境では `Text.width` の計測のたびに
 * HTMLCanvasElement.getContext の "Not implemented" が
 * console.error へ出て、既存テスト TC-C-01 (生成→切替→destroy で
 * console を汚染しない) が落ちることが判明した。本シーンは
 * ラベル集合が閉じていて全ラベルの実測が揃っているため、
 * 実測値を定数として max() へ渡す方式に切り替えた (現行フォント
 * では全行とも下限が勝ち、判定幅は従来と一致する)。
 */
export const SOUND_ROW_MAX_DISPLAY_WIDTH_PX = 347.0
/** 言語行 (landscape) の実測最大表示幅 [px] (Issue #340)。 */
export const LANGUAGE_ROW_MAX_DISPLAY_WIDTH_PX = 589.7
/** 言語行 (portrait、34px) の実測最大表示幅 [px] (Issue #340)。 */
export const LANGUAGE_ROW_PORTRAIT_MAX_DISPLAY_WIDTH_PX = 401.0

/**
 * portrait 言語行の文字サイズ [px] (Issue #252)。
 *
 * Issue #228 の報告事項だった portrait (幅 420px) での左端はみ出しは、
 * 実測でラベル左端が画面外へ切れることが確認されたため、ユーザーの
 * 新ルール (「邪魔なくらいはみ出さなかったらそのままでもいいし、
 * その時だけ文字ちっちゃくして重ならんくすればそれでいい」) に
 * 基づき、portrait の言語行だけをスコープ例外として縮小する
 * (DESIGN.md §3)。landscape の言語行と、両向きのサウンド行は
 * 50px のまま変えない。
 *
 * 導出 (Noto Sans CJK Bold の実測幅): 最長ラベル
 * 「言語 / Language: English」は 50px 時 589.6px (ja の
 * 「言語 / Language：日本語」は Issue #256 の区切り統一で
 * 旧「言語 / Language: 日本語」の 559.3px から 581.7px へ変わった)。
 * portrait で使える幅は
 * 右端 rowsRightX = 202 (中心原点) から左マージン 8px (左端 −202)
 * までの 404px であり、589.6 × (34/50) = 401.0px ≤ 404px、
 * 35px では 412.8px > 404px となるため、収まる最大の整数サイズは
 * 34px (ja でも 581.7 × (34/50) = 395.6px で収まる)。
 */
const LANGUAGE_ROW_PORTRAIT_FONT_SIZE_PX = 34

/**
 * portrait 言語行のタップ判定幅の下限 [px] (Issue #252、Issue #340
 * で下限化)。
 * ラベルの左端が画面左端 (−210) + 8px マージン = −202 より内側に
 * 来るよう、rowsRightX (202) − 左端 (−202) = 404 とする。
 * Issue #272 でラベルは右端固定アンカーになったが、最長ラベル
 * (34px 時 en 401.0px / ja 395.6px) は本幅の内側に収まり、
 * 左端も −199 / −193.6 でマージン −202 の内側に収まるため、
 * 本幅は判定帯の幅としてそのまま成り立つ。
 * Issue #340: 最長ラベル (en 401.0px) との余裕が +3.0px しかない
 * ため、実際の判定幅は `rowHitWidthPx(本値, 実測最大表示幅 401.0)`
 * で決める (サウンド行と同じ実測記録ベース)。
 */
const LANGUAGE_ROW_PORTRAIT_HIT_WIDTH_PX = 404

/**
 * 見出し画像の表示高さ [px] (Issue #257)。
 * ResultScene の見出し (Issue #208) と同じ流儀・同じ値: 画像全体
 * (ドット文字 + グロー) の高さを 64 に揃える。ResultScene 側の
 * `HEADLINE_DISPLAY_HEIGHT_PX` は export されているが、幅キャップ
 * (下記) は ResultScene の private 定数のため、見出し表示の計算を
 * 完結させるには両方をここへ揃える必要がある。シーン間の import で
 * 片方だけを共有すると値の出所が割れるため、ResultScene と同じ
 * 値・同じ計算を本シーン側に持つ (共通化のために ResultScene は
 * 書き換えない)。
 */
const HEADLINE_DISPLAY_HEIGHT_PX = 64

/**
 * 見出し画像の表示幅の上限 [px] (Issue #257)。
 * ResultScene の `HEADLINE_MAX_WIDTH_PX` (Issue #208) と同じ値:
 * モード別のビュー幅から内側マージンを引いた上限で、高さ基準の
 * スケールと小さい方を採る。
 */
const HEADLINE_MAX_WIDTH_PX: Record<LayoutMode, number> = {
  landscape: 720,
  portrait: 380,
}

/** portrait 言語行専用のスタイル対 (Issue #252)。 */
const languagePortraitBaseStyle = clickableTextStyle(
  LANGUAGE_ROW_PORTRAIT_FONT_SIZE_PX
)
const languagePortraitHoverStyle = clickableHoverTextStyle(
  LANGUAGE_ROW_PORTRAIT_FONT_SIZE_PX
)

export class OptionsScene extends Container {
  private readonly opts: OptionsSceneOptions
  private readonly soundManager: SoundManager | null
  private readonly soundText: Text
  private readonly languageText: Text
  private readonly underline: Graphics
  private readonly unsubMute: (() => void) | null
  private readonly unsubLanguage: () => void
  /** 現在適用中のレイアウト (配置は layout.ts の純粋関数で決まる)。 */
  private layout: OptionsLayout = optionsLayout(VIEW_W, VIEW_H)
  private envSprite: Sprite | null = null
  private grade: Graphics | null = null
  /** 見出し (Issue #257): 専用の画面見出し画像
   * (settings-heading-en.png、Issue #262 で英語のみ) を使う Sprite。テクスチャが
   * 無い環境では従来の Text に倒す。 */
  private readonly heading: Sprite | Text
  private soundRow: RowEntry | null = null
  private languageRow: RowEntry | null = null
  private backRow: RowEntry | null = null
  /** 現在 hover 中の行 (下線の追随先)。hover が無ければ null。 */
  private hoveredRow: RowEntry | null = null

  constructor(opts: OptionsSceneOptions) {
    super()
    this.opts = opts
    this.soundManager = opts.soundManager ?? null
    const layout = this.layout

    // --- 全面写真 (full-bleed、TitleScene と同じ手法) ---
    const envTex = getEnvTexture()
    if (envTex) {
      const env = new Sprite(envTex)
      env.anchor.set(0.5)
      env.x = 0
      env.y = 0
      this.addChild(env)
      this.envSprite = env
      this.grade = new Graphics()
      this.addChild(this.grade)
    }

    // --- 見出し (最小限) ---
    // Issue #257: 見出し「設定」は画面タイトルとして、リザルト見出しと
    // 同じ見出し系統の専用画像 (settings-heading-en.png) で出す
    // (Issue #228 で流用していたメイン段のメニュー画像は廃止)。
    // テクスチャが無い環境では従来の小さな Text 見出しに
    // フォールバックする。
    const headingTexture = getSettingsHeadingTexture()
    if (headingTexture) {
      const sprite = new Sprite(headingTexture)
      sprite.anchor.set(0.5)
      sprite.eventMode = 'passive'
      this.heading = sprite
      this.addChild(sprite)
    } else {
      const heading = new Text({
        text: t('optionsTitle'),
        style: {
          fontFamily: 'Inter, system-ui, sans-serif',
          fontSize: 15,
          fontWeight: '600',
          fill: UI_TEXT_PRIMARY,
          align: 'center',
          letterSpacing: 14,
        },
      })
      heading.anchor.set(0.5)
      heading.alpha = 0.78
      heading.x = 7 // letterSpacing の右余りを相殺して光学中央へ (TitleScene と同じ)
      this.heading = heading
      this.addChild(heading)
    }

    // --- hover 下線 (TitleScene と同じ応答) ---
    this.underline = new Graphics()
    this.underline.alpha = 0
    this.addChild(this.underline)

    // --- サウンド行 ---
    const soundRow = this.addRow(
      layout.soundRowY,
      () => this.toggleSound(),
      undefined,
      SOUND_ROW_HIT_WIDTH_PX
    )
    this.soundRow = soundRow
    this.soundText = soundRow.text
    this.refreshSoundLabel()

    // --- 言語行 (Issue #183) ---
    // ラベルは日英併記のため他の行より長いので、タップ判定幅だけ
    // 広げる。Issue #228 で 50px 化したため最長ラベル
    // 「言語 / Language: English」(≈600px) を覆う 640px とする。
    // portrait では Issue #252 のスコープ例外 (34px + 判定幅 404px)
    // を applyLayout / placeRow が適用する (構築時は landscape 既定)。
    const languageRow = this.addRow(
      layout.languageRowY,
      () => this.toggleLanguage(),
      undefined,
      LANGUAGE_ROW_HIT_WIDTH_PX,
      false,
      true
    )
    this.languageRow = languageRow
    this.languageText = languageRow.text
    this.refreshLanguageLabel()

    // --- もどる行 (Issue #224: 左上の独立要素) ---
    this.backRow = this.addRow(
      layout.backRowY,
      () => this.back(),
      t('back'),
      220,
      true
    )

    // 初期配置 (横長) を一括で適用する。以後のリサイズ追随は
    // main.ts が applyLayout() を呼ぶ。
    this.applyLayout(layout.viewW, layout.viewH)

    // M キー等の外部からの切替にも表示を追随させる。
    this.unsubMute = this.soundManager
      ? this.soundManager.onMuteChange(() => this.refreshSoundLabel())
      : null

    // 言語も同じ流儀: 外部からの setLanguage に表示を追随させる。
    // Issue #203 で言語行だけでなく、見出し・サウンド行・もどる行も
    // 辞書経由になったため、それらも合わせて描き直す。
    this.unsubLanguage = onLanguageChange(() => {
      this.refreshLanguageLabel()
      this.refreshLocalizedLabels()
    })

    this.eventMode = 'static'
    this.cursor = 'default'
  }

  /**
   * KeyboardManager のコマンドを subscribe する。
   * 戻り値は unsubscribe。
   * - cancel (Esc) → もどる
   * - confirm (Enter / Space) → サウンド切替 (従来通り)
   * - select1 (1) → サウンド切替、select2 (2) → 言語切替 (Issue #183)
   *
   * 数字キーの割り当てはタイトル画面メイン段の流儀 (1 / 2 / 3 が
   * 行を直接指す) に倣ったもので、カーソルによる行選択は持たない。
   * select3 以降には割り当てない (設定行は 2 行だけである)。
   *
   * 長押しのオートリピートについて (現行仕様): KeyboardManager は
   * confirm / cancel 等については keydown のリピートを素通しする
   * 既存設計のため (drop / hardDrop のリピートは Issue #129 で抑止)、
   * Enter / Space を長押しすると confirm がリピート回数分発火し、
   * ミュートもその回数分反転する。select1 / select2 も同じ扱いで、
   * リピートは素通しされるため、`1` / `2` を長押しするとリピート
   * 1 回ごとにサウンド / 言語が 1 回切り替わる (confirm と同じ方針)。
   * これは現行仕様として固定する (select2 側は TC-183-O-14 が固定)。
   */
  attachInputs(keyboard: KeyboardManager): () => void {
    const handler = (cmd: KeyboardCommand): void => {
      switch (cmd) {
        case 'cancel':
          this.back()
          break
        case 'confirm':
        case 'select1':
          this.toggleSound()
          break
        case 'select2':
          this.toggleLanguage()
          break
        default:
          break
      }
    }
    return keyboard.onCommand(handler)
  }

  // ----------------------------------------------------------------------
  // private
  // ----------------------------------------------------------------------

  /**
   * 言語に依存する表示 (見出し・サウンド行・もどる行) を現在の
   * 言語で描き直す (Issue #203)。言語行は日英併記のため対象外で、
   * `refreshLanguageLabel` が別に担う。
   */
  private refreshLocalizedLabels(): void {
    if (this.heading instanceof Sprite) {
      const tex = getSettingsHeadingTexture()
      this.heading.texture = tex ?? this.heading.texture
      this.placeHeading()
    } else {
      this.heading.text = t('optionsTitle')
    }
    this.refreshSoundLabel()
    if (this.backRow) {
      this.backRow.text.text = t('back')
      if (this.hoveredRow === this.backRow) {
        this.drawUnderline(this.backRow)
      }
    }
  }

  /** サウンド行の表示を SoundManager の現在値で描き直す。 */
  private refreshSoundLabel(): void {
    const muted = this.soundManager?.isMuted() ?? false
    this.soundText.text = muted ? t('soundOff') : t('soundOn')
    // hover 中にラベルが変わると幅も変わるため、下線を現在の
    // ラベル幅で描き直す (旧ラベル幅の下線が残らないように)。
    if (this.soundRow && this.hoveredRow === this.soundRow) {
      this.drawUnderline(this.soundRow)
    }
  }

  private toggleSound(): void {
    // 切替音は鳴らさない (ミュートへ切り替えた直後に鳴らしても
    // 聞こえないため)。
    this.soundManager?.toggleMute()
  }

  /**
   * 言語行の表示を言語設定の現在値で描き直す (Issue #183)。
   * ラベルは切り替え前の言語でも探せるよう常に日英併記とし、
   * 末尾に現在の選択を示す。
   */
  private refreshLanguageLabel(): void {
    const lang = getLanguage()
    this.languageText.text =
      lang === 'ja' ? '言語 / Language：日本語' : '言語 / Language: English'
    // hover 中にラベルが変わると幅も変わるため、サウンド行と同じく
    // 下線を現在のラベル幅で描き直す。
    if (this.languageRow && this.hoveredRow === this.languageRow) {
      this.drawUnderline(this.languageRow)
    }
  }

  private toggleLanguage(): void {
    // 切替音は鳴らさない (サウンド行と同じく、設定変更そのものは無音)。
    // 表示の更新は setLanguage の通知 (onLanguageChange) 経由で
    // refreshLanguageLabel が担う。
    const next: Language = getLanguage() === 'ja' ? 'en' : 'ja'
    setLanguage(next)
  }

  private back(): void {
    this.soundManager?.playSfx('ui-select')
    this.opts.onBack()
  }

  /**
   * ビュー寸法に応じた配置を適用する (Issue #85、Issue #99 で
   * モード渡しから寸法渡しへ移行)。
   *
   * 配置の数値は layout.ts の `optionsLayout` (純粋関数) が決め、
   * ここは表示オブジェクトへ反映するだけ。状態は持たない。
   */
  applyLayout(viewW: number, viewH: number): void {
    const layout = optionsLayout(viewW, viewH)
    this.layout = layout

    if (this.envSprite) {
      const tex = this.envSprite.texture
      const scale = coverScaleForView(
        layout.viewW,
        layout.viewH,
        tex.width,
        tex.height
      )
      this.envSprite.scale.set(scale)
    }
    if (this.grade) {
      this.grade.clear()
      this.grade
        .rect(-layout.viewW / 2, -layout.viewH / 2, layout.viewW, layout.viewH)
        .fill({ color: UI_BG, alpha: 0.28 })
    }
    this.placeHeading()
    if (this.soundRow) this.placeRow(this.soundRow, layout.soundRowY, layout)
    if (this.languageRow) {
      this.placeRow(this.languageRow, layout.languageRowY, layout)
    }
    if (this.backRow) this.placeRow(this.backRow, layout.backRowY, layout)
    // hover 中の行があれば、下線をその行の新しい位置へ描き直す
    // (再配置前の位置に残留させない)。
    if (this.hoveredRow) this.drawUnderline(this.hoveredRow)
  }

  /** 見出しの配置 (y と画像スケール)。 */
  private placeHeading(): void {
    this.heading.y = this.layout.headingY
    if (this.heading instanceof Sprite) {
      // 見出し画像 (Issue #257): ResultScene の見出し (Issue #208) と
      // 同じ流儀で、表示高さを HEADLINE_DISPLAY_HEIGHT_PX に揃えつつ、
      // モード別の幅上限を超えないスケールにする。
      const tex = this.heading.texture
      if (tex.width > 0 && tex.height > 0) {
        const scale = Math.min(
          HEADLINE_DISPLAY_HEIGHT_PX / tex.height,
          HEADLINE_MAX_WIDTH_PX[this.layout.mode] / tex.width
        )
        this.heading.scale.set(scale)
      }
    }
  }

  /** hover 下線を指定行の現在位置に描く (設定行は右端固定アンカー、Issue #272)。 */
  private drawUnderline(entry: RowEntry): void {
    const w = entry.text.width
    // 実左端はアンカーで共通に求まる: 設定行 (anchor.x = 1) では
    // x − w、「もどる」行 (anchor.x = 0) では x そのもの。
    const left = entry.text.x - entry.text.anchor.x * w
    // 下線の縦位置は文字サイズに比例: 50px 行は +34、「もどる」
    // (20px 例外) は従来の +17 (Issue #228)。portrait の言語行
    // (Issue #252 の 34px 例外) は同じ比率 (34/50) で +23 になる。
    const dy = entry.isBack
      ? 17
      : Math.round(
          34 * ((entry.text.style.fontSize as number) / OPERABLE_FONT_SIZE_PX)
        )
    this.underline.clear()
    this.underline
      .moveTo(left, entry.centerY + dy)
      .lineTo(left + w, entry.centerY + dy)
      .stroke({ color: UI_SECONDARY, alpha: 0.9, width: 1 })
    this.underline.alpha = 0.85
  }

  private placeRow(row: RowEntry, cy: number, layout: OptionsLayout): void {
    row.centerY = cy
    row.text.y = cy
    // Issue #224: 設定行はバンド右端 (rowsRightX) から左へ張るバンド、
    // もどる行は左上マージン (backX) から左端固定。
    // Issue #272: 設定行のラベルは右端固定アンカー (anchor.x = 1) で
    // text.x = rowsRightX に置き、右端が常に rowsRightX の線に揃う
    // (旧来の左端固定では英語の短いラベルほど右端が引っ込んだ)。
    // 判定帯の矩形 (ビュー座標) は従来と同一: 設定行は
    // [rowsRightX − hitWidth, rowsRightX] × 行高であり、Text ローカル
    // では hitArea.x = −hitWidth になる (anchor とは独立)。
    // 判定帯の高さは行ごとに違う: 設定行は layout.rowHeight、
    // もどる行は BackButton 例外の BACK_BUTTON_ROW_HEIGHT_PX
    // (layout.backRowHeight、Issue #228 レビュー修正)。
    const hitHeight = row.isBack ? layout.backRowHeight : layout.rowHeight
    // Issue #252: portrait の言語行だけはスコープ例外の判定幅
    // (404px) を使う。landscape では従来の 640px に戻る。
    const floorHitWidth =
      row.isLanguage && layout.mode === 'portrait'
        ? LANGUAGE_ROW_PORTRAIT_HIT_WIDTH_PX
        : row.hitWidth
    // Issue #340: 設定行 (サウンド / 言語) の判定幅は
    // max(行の下限, 実測最大表示幅) で決める (#337 の原則)。
    // 実効表示幅は実測記録の定数を使う (方式の選択理由は
    // SOUND_ROW_MAX_DISPLAY_WIDTH_PX のコメント参照)。
    // 「もどる」行は BackButton 級の設計 (推定表示幅を覆う固定値)
    // のため対象外で、従来の下限値のままにする。
    const measuredMaxDisplayWidth = row.isLanguage
      ? layout.mode === 'portrait'
        ? LANGUAGE_ROW_PORTRAIT_MAX_DISPLAY_WIDTH_PX
        : LANGUAGE_ROW_MAX_DISPLAY_WIDTH_PX
      : SOUND_ROW_MAX_DISPLAY_WIDTH_PX
    const hitWidth = row.isBack
      ? floorHitWidth
      : rowHitWidthPx(floorHitWidth, measuredMaxDisplayWidth)
    row.text.x = row.isBack ? layout.backX : layout.rowsRightX
    row.hitArea.x = row.isBack ? 0 : -hitWidth
    row.hitArea.width = hitWidth
    row.hitArea.y = -hitHeight / 2
    row.hitArea.height = hitHeight
    // Issue #252: 言語行のスタイルも向きに合わせて選び直す
    // (hover 中なら hover 対)。他の行は向きで変わらない。
    if (row.isLanguage) {
      row.text.style = this.rowStyle(row, this.hoveredRow === row)
    }
  }

  /**
   * 行のスタイルを選ぶ (Issue #252)。
   * portrait の言語行だけスコープ例外の 34px 対、それ以外は従来通り
   * (設定行 50px 対 / もどる行 20px 対)。
   */
  private rowStyle(row: RowEntry, hovered: boolean): TextStyle {
    if (row.isBack) {
      return hovered ? backRowHoverStyle : backRowBaseStyle
    }
    if (row.isLanguage && this.layout.mode === 'portrait') {
      return hovered ? languagePortraitHoverStyle : languagePortraitBaseStyle
    }
    return hovered ? rowHoverStyle : rowBaseStyle
  }

  /**
   * 素のテキスト行を追加する。hover でグロー + 下線、タップ判定は行全体。
   * `label` 省略時は表示テキストを呼び出し側が管理する
   * (サウンド行・言語行)。`hitWidth` はタップ判定の幅で、長いラベルの
   * 行 (言語行) だけ広げるためにある (省略時は従来の 220px)。
   */
  private addRow(
    cy: number,
    onTap: () => void,
    label?: string,
    hitWidth = 220,
    isBack = false,
    isLanguage = false
  ): RowEntry {
    const text = new Text({
      text: label ?? '',
      style: isBack ? backRowBaseStyle : rowBaseStyle,
    })
    // Issue #272: 設定行は右端固定アンカー (anchor.x = 1)、
    // もどる行だけ左端固定 (anchor.x = 0)。配置 x は placeRow が
    // レイアウトから決める。
    text.anchor.set(isBack ? 0 : 1, 0.5)
    text.x = 0
    text.y = cy
    text.eventMode = 'static'
    text.cursor = 'pointer'
    // 初期の判定帯も placeRow と同じ規則 (もどる行は BackButton 例外
    // の 46px、設定行はレイアウトの行高)。設定行の帯は Text
    // ローカルで右端 (x = 0) から左へ張る。
    const hitHeight = isBack ? BACK_BUTTON_ROW_HEIGHT_PX : this.layout.rowHeight
    const hitArea = new Rectangle(
      isBack ? 0 : -hitWidth,
      -hitHeight / 2,
      hitWidth,
      hitHeight
    )
    text.hitArea = hitArea
    this.addChild(text)

    const entry: RowEntry = {
      text,
      hitArea,
      centerY: cy,
      hitWidth,
      isBack,
      isLanguage,
    }

    text.on('pointerover', () => {
      text.style = this.rowStyle(entry, true)
      this.hoveredRow = entry
      this.drawUnderline(entry)
    })
    text.on('pointerout', () => {
      text.style = this.rowStyle(entry, false)
      if (this.hoveredRow === entry) this.hoveredRow = null
      this.underline.alpha = 0
    })
    text.on('pointertap', onTap)
    return entry
  }

  override destroy(options?: Parameters<Container['destroy']>[0]): void {
    this.unsubMute?.()
    this.unsubLanguage()
    super.destroy(options ?? { children: true })
  }
}
