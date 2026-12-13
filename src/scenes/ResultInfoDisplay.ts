/**
 * リザルト情報ブロック (Issue #228 追加指示)。
 *
 * 見出し (ゲームオーバー / クリア 等) の下に出す TIME / SCORE /
 * MOVES の情報ブロック。ユーザーの指示により:
 * - 統一レイアウト: 全リザルト種別 (シングルのゲームオーバー、
 *   タイムアタックのクリア、問題の成功 / 失敗、対戦の勝敗) で項目・
 *   順序・位置は同一 (`layout.ts` の `resultInfoLayout`): TIME /
 *   SCORE / MOVES のデータ行の中心 y は種別によらず完全に一致する。
 *   対戦はプレイヤーごとのブロックを同じ構造で左右対称に置き、
 *   プレイヤーヘッダ (P1 / P2) は対戦専用の追加要素として TIME 行の
 *   上に置く (データ行は動かさない)。
 * - スラッシュ区切りの複合行は廃止: 各データは自分の行を持つ
 *   (旧 `N 手 / SCORE: M`、`P1: N 手 / P2: M 手` は廃止)。
 * - ラベルは言語設定によらず英語 (TIME / SCORE / MOVES) で固定。
 * - 数字はニキシー管表示: ゲーム中の表示器と同じグリフアート・
 *   明滅 (`NixieGlyphRow`) で描く。プレーンなテキストで数字を出す
 *   ことはしない。ラベルだけは文字グリフが無いため、ニキシー行の
 *   邪魔をしない小さなテキストで添える (表示器のフォールバックと
 *   同じく、アートワークが読めない環境では数字もテキストへ倒す
 *   装飾レイヤーの契約)。
 *
 * TIME / SCORE / MOVES の形式はすべてライブ表示器と同一で、
 * 整形の唯一の定義は `src/game/scoreDisplay.ts` (Issue #236 で統一:
 * TIME は `M:SS.mmm`、SCORE は根拠ある 6 桁 0 埋め、MOVES は
 * 3 桁 0 埋め。桁・0 埋めの根拠は scoreDisplay.ts と DESIGN.md)。
 * 小数点グリフは Issue #228 で `nixie-dot.png` を追加。
 *
 * Issue #248: ユーザー指示「timeという文字と近すぎるので破綻しない
 * 程度に離したほうがいい」を受け、ラベル列 (ラベルと対戦の
 * プレイヤーヘッダ) をブロック左端から左へ
 * `RESULT_INFO_LABEL_LEFT_OFFSET_PX` (12px) ずらしてラベルと数字の
 * 間隔を広げた。数字 (digits / fallbackDigits) の位置は不変
 * (対戦の数字インク側クリアランスに右への余地が無いため。導出は
 * layout.ts の同定数のコメント参照)。
 *
 * Issue #271: 分が 3 桁になる TIME 行 ("100:00.000"、自然幅
 * 337.0px) はブロック幅 320px を超えて破綻するため、基準行
 * "99:59.999" (301.1px) を超える行だけを一様に縮小して収める
 * (導出は layout.ts の `resultInfoRowFitScale`)。基準以下の行は
 * スケール 1 で従来と完全に同一の配置になる。縮小時も右セル端は
 * ブロック右端に固定し、行の垂直中心は行中心 y に保つ。
 * フォールバック (テキスト) 経路は 22px テキストの右アンカーで、
 * "100:00.000" でも約 120px とブロック幅に十分収まるため変更しない。
 */
import { Container, Text } from 'pixi.js'
import { UI_P1, UI_P2, UI_TEXT_PRIMARY } from '../constants/colors'
import {
  formatElapsedMs,
  formatMovesDigits,
  formatScoreDigits,
} from '../game/scoreDisplay'
import {
  RESULT_INFO_BLOCK_WIDTH_PX,
  RESULT_INFO_GLYPH_HEIGHT_PX,
  RESULT_INFO_LABEL_LEFT_OFFSET_PX,
  resultInfoLayout,
  resultInfoRowFitScale,
  type ResultLayout,
} from './layout'
import { NixieGlyphRow } from './NixieScoreDisplay'
import { CLICKABLE_FONT_FAMILY } from './clickableStyle'

/** リザルト情報 1 プレイヤー分 (Issue #228)。null の項目は数字を出さない (行位置は保つ)。 */
export interface ResultInfoEntry {
  elapsedMs?: number | null
  score?: number | null
  moves?: number | null
}

/** 情報項目の固定順序 (全種別共通)。ラベルは英語固定。 */
export const RESULT_INFO_LABELS = ['TIME', 'SCORE', 'MOVES'] as const

/** 1 プレイヤー分の表示文字列 (TIME / SCORE / MOVES の順、観測用にも使う)。 */
export function resultInfoRowStrings(
  entry: ResultInfoEntry
): [string, string, string] {
  return [
    entry.elapsedMs === null || entry.elapsedMs === undefined
      ? ''
      : formatElapsedMs(entry.elapsedMs),
    entry.score === null || entry.score === undefined
      ? ''
      : formatScoreDigits(entry.score),
    entry.moves === null || entry.moves === undefined
      ? ''
      : formatMovesDigits(entry.moves),
  ]
}

/**
 * ラベルのスタイル (Issue #228 レビュー修正): 非操作ラベルも他の
 * 掃討対象と同じく共有ゴシック書体 (CLICKABLE_FONT_FAMILY) に寄せる。
 * サイズ 13px・alpha 0.72 の静かな添え字である点は不変 (ニキシー行の
 * 識別ラベルであり、文字グリフは存在しない。DESIGN.md §3 の例外一覧)。
 */
const LABEL_STYLE = {
  fontFamily: CLICKABLE_FONT_FAMILY,
  fontSize: 13,
  fontWeight: '600' as const,
  fill: UI_TEXT_PRIMARY,
  letterSpacing: 3,
}

/** 配置し直しの対象要素 (プレイヤー添字と行添字で位置が決まる)。 */
interface PlacedElement {
  obj: Container | Text
  player: number
  /** -1 = プレイヤーヘッダ、0..2 = TIME / SCORE / MOVES。 */
  row: number
  kind: 'header' | 'label' | 'digits' | 'fallbackDigits'
  /** digits の表示文字列 (Issue #271 の行フィット導出に使う)。 */
  text?: string
}

export class ResultInfoDisplay extends Container {
  /** ニキシー表示かテキストフォールバックか (表示器と同じ契約)。 */
  readonly renderMode: 'artwork' | 'fallback'
  private readonly rows: NixieGlyphRow[] = []
  private readonly placed: PlacedElement[] = []
  private readonly entries: ResultInfoEntry[]
  /** 明滅の評価に使う蓄積時計 [ms] (`update` で進める)。 */
  private nowMs = 0

  constructor(entries: ResultInfoEntry[], layout: ResultLayout) {
    super()
    this.entries = entries
    this.renderMode = NixieGlyphRow.artworkReady() ? 'artwork' : 'fallback'
    const playerColors = [UI_P1, UI_P2]
    for (let p = 0; p < entries.length; p++) {
      // プレイヤーヘッダ (P1 / P2、対戦のみ): 数字ではない識別
      // ラベルのため、対戦盤面のプレイヤー表示と同じく共有ゴシック
      // 書体 + プレイヤー色のテキストで出す (ニキシー管に P の
      // グリフは無い)。配置は applyLayout が決める。
      const header = new Text({
        text: `P${p + 1}`,
        style: {
          fontFamily: CLICKABLE_FONT_FAMILY,
          fontSize: 16,
          fontWeight: '700',
          fill: playerColors[p] ?? UI_TEXT_PRIMARY,
          letterSpacing: 2,
        },
      })
      header.anchor.set(0, 0.5)
      this.placed.push({ obj: header, player: p, row: -1, kind: 'header' })
      this.addChild(header)
      const strings = resultInfoRowStrings(entries[p])
      for (let i = 0; i < RESULT_INFO_LABELS.length; i++) {
        const label = new Text({
          text: RESULT_INFO_LABELS[i],
          style: LABEL_STYLE,
        })
        label.anchor.set(0, 0.5)
        label.alpha = 0.72
        this.placed.push({ obj: label, player: p, row: i, kind: 'label' })
        this.addChild(label)
        if (this.renderMode === 'artwork') {
          const row = new NixieGlyphRow()
          row.setText(strings[i], RESULT_INFO_GLYPH_HEIGHT_PX)
          this.rows.push(row)
          this.placed.push({
            obj: row.container,
            player: p,
            row: i,
            kind: 'digits',
            text: strings[i],
          })
          this.addChild(row.container)
        } else {
          const text = new Text({
            text: strings[i],
            style: {
              fontFamily: 'Inter, system-ui, sans-serif',
              fontSize: 22,
              fontWeight: '700',
              fill: UI_TEXT_PRIMARY,
            },
          })
          text.anchor.set(1, 0.5)
          this.placed.push({
            obj: text,
            player: p,
            row: i,
            kind: 'fallbackDigits',
          })
          this.addChild(text)
        }
      }
    }
    this.applyLayout(layout)
  }

  /**
   * 配置を適用する (純粋関数 `resultInfoLayout` が数値を決める)。
   * シングル / portrait 等のモード切替でも内部の相対構造は保たれる。
   */
  applyLayout(layout: ResultLayout): void {
    const blocks = resultInfoLayout(layout, this.entries.length)
    for (const el of this.placed) {
      const block = blocks[el.player]
      if (!block) continue
      const leftX = block.centerX - RESULT_INFO_BLOCK_WIDTH_PX / 2
      const rightX = block.centerX + RESULT_INFO_BLOCK_WIDTH_PX / 2
      // ラベル列 (ヘッダとラベル) はブロック左端から左へずらす
      // (Issue #248)。数字側は一切動かさない。
      const labelX = leftX - RESULT_INFO_LABEL_LEFT_OFFSET_PX
      if (el.kind === 'header') {
        el.obj.visible = block.headerCenterY !== null
        el.obj.x = labelX
        el.obj.y = block.headerCenterY ?? 0
      } else if (el.kind === 'label') {
        el.obj.x = labelX
        el.obj.y = block.rowCenterYs[el.row]
      } else if (el.kind === 'digits') {
        const row = this.rows.find(r => r.container === el.obj)
        // Issue #271: 基準行を超える行だけ一様に縮小する。自然幅は
        // 描画済みの行幅ではなく純粋関数 `resultInfoRowFitScale`
        // (文字列と設計高さからの導出) で決める — 配置の数値は
        // すべて純粋導出側に置く本ブロックの流儀に従い、描画側の
        // 実測幅に依存させない。スケール 1 のときは setText の
        // キャッシュにより再配置は起きず、従来と同一になる。
        const fit = resultInfoRowFitScale(el.text ?? '')
        const glyphHeight = RESULT_INFO_GLYPH_HEIGHT_PX * fit
        row?.setText(el.text ?? '', glyphHeight)
        // 右セル端はブロック右端に固定し、垂直中心は行中心 y に保つ
        // (縮小した分だけ上端を下げる)。
        el.obj.x = rightX - (row?.width ?? 0)
        el.obj.y = block.rowCenterYs[el.row] - glyphHeight / 2
      } else {
        el.obj.x = rightX
        el.obj.y = block.rowCenterYs[el.row]
      }
    }
  }

  /** 表示中の文字列 (プレイヤー × TIME/SCORE/MOVES、テスト・観測用)。 */
  getRowStrings(): [string, string, string][] {
    return this.entries.map(e => resultInfoRowStrings(e))
  }

  /**
   * 明滅を進める (ResultScene.update から毎フレーム)。
   * 時刻は引数のフレーム時間だけを蓄積し、壁時計には依存しない
   * (表示器と同じ規律。テストでは deltaMS を積んで再現できる)。
   */
  update(deltaMS: number): void {
    if (!Number.isFinite(deltaMS) || deltaMS < 0) deltaMS = 0
    this.nowMs += deltaMS
    for (const row of this.rows) row.applyFlicker(this.nowMs)
  }
}
