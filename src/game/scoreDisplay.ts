/**
 * ニキシー管スコア表示の純粋ロジック (Issue #109)。
 *
 * スコア表示は右上の plain text (Issue #83) から、机上のニキシー管表示物
 * (生成アートワークのスプライト合成) へ置き換わる。ここにはその表示に
 * 必要な「計算」だけを置く: 数字文字列への整形、経過時間の整形、差分の
 * 表示窓の管理、表示ユニットの寸法計算。PixiJS / DOM / Date / 乱数には
 * 一切依存しない (時刻はすべて引数 `nowMs` で注入する) ため、単体テストで
 * 全挙動を固定できる。描画は `src/scenes/NixieScoreDisplay.ts` が担い、
 * シーン側は state の score と消去通知を配線するだけにする。
 *
 * 加点の式は `ChainRunner.scoreGainForClear` が唯一の定義であり、ここでは
 * 再エクスポートするだけ (差分表示が実加点とずれないための一本化)。
 */
import { scoreGainForClear } from './ChainRunner'

export { scoreGainForClear }
export type { ClearGroup } from './ChainRunner'
export {
  GARBAGE_FIRST_THRESHOLD,
  GARBAGE_SECOND_THRESHOLD,
  GARBAGE_THRESHOLD_STEP,
  SCORE_GROUP_BASE_PER_BLOCK_SQUARED,
  SCORE_SEVEN_RUN_3,
  SCORE_SEVEN_RUN_4,
  SCORE_SEVEN_RUN_5_OR_MORE,
  SCORE_SIMULTANEOUS_BONUS_PER_EXTRA_GROUP,
  chainMultiplierForLevel,
  garbageCountForMoveScore,
  groupBaseScore,
  sevenRunScoreForLength,
  simultaneousMultiplierForGroupCount,
} from './ChainRunner'

/**
 * スコア管の桁数 (Issue #236 で根拠を明文化)。
 *
 * 根拠 (実値域): スコアアタックの長いランでも現実的な累計は数十万点
 * 台まで。内訳の目安 — 1 手の加点は #166 の式 (基本点 = ブロック数²
 * × 20、7 連続の置き換え基本点は最大 6000、同時消し倍率 ×(1 + 0.5
 * ×(G−1))、連鎖倍率 n(n+1)/2) と 5×10 盤面のブロック総数 (最大 50)
 * から、大きな連鎖でも 1 手 ≈ 数万点が現実的な上限であり、数百手の
 * ランで平均数百〜千点/手と置いても累計は 10^6 に届かない。よって
 * 6 桁 (0..999,999) が現実的な上限を覆う最小の幅である。
 * 利点: 管の本数が固定され、スコアが伸びても表示器が横にずれない。
 * 0 埋めはこの固定幅を保つためだけにあり、根拠のない余分な桁は
 * 付けない。実スコアが 6 桁を超えたら切り捨てずそのまま伸ばす
 * (表示が実スコアと食い違うより管が増える方が正しい、という
 * 従来規則を維持)。
 */
export const SCORE_DIGIT_COUNT = 6

/**
 * スコアを管に並べる数字文字列へ整形する (純粋関数)。
 *
 * - 0 埋めで {@link SCORE_DIGIT_COUNT} 桁に揃える (管の本数を固定する
 *   ため。実物のニキシー管表示器と同じ考え方)。
 * - 桁を超えたら切り捨てずに伸ばす (表示が実スコアと食い違うより、
 *   管が 1 本増える方が正しい)。
 * - 負値・非有限値は 0 として扱う (スコアは負にならない前提の防御)。
 */
export function formatScoreDigits(
  score: number,
  digitCount: number = SCORE_DIGIT_COUNT
): string {
  const n = Number.isFinite(score) ? Math.max(0, Math.floor(score)) : 0
  return String(n).padStart(digitCount, '0')
}

/**
 * 経過時間行の幅予算 [通常グリフ本数換算] (レイアウト専用、Issue #236)。
 * 注意: この予算は正典形式 `M:SS.mmm` の最大幅ではない。9:59.999 は
 * 8 文字で、`.` が 0.45 本分の細いグリフでも通常グリフ換算 7.45 本 +
 * 間隔 7 個となり、実幅は予算 (7 本 + 間隔 6 個) を scale 1 で
 * 約 8.4px 超える。帰結はモード別に次の通りで、いずれも許容済み:
 * - `time`: 右パディング (8px) が超過分をほぼ吸収し、9:59.999 で行の
 *   右端がユニットの右端を約 0.36px だけ超える (サブピクセル)。
 * - `full`: 10:00.000 以上では左へ伸びる時間行 (約 138px) が、
 *   上限近い差分 (+16760、約 96.8px) と差分の表示窓 (3 秒) の間
 *   約 8.8px 重なりうる (半透明グリフであり切り捨てはしない、
 *   既知のトレードオフ)。
 * 10 分以上では行はこの予算を超えて伸びる (切り捨てない)。
 * ユニット寸法は Issue #109 から変えないための値。
 *
 * Issue #271 で 100 分 ("100:00.000") の実害をセル幾何から判定した
 * (画素実測ではなくセル基準の導出値、Issue #271 の記録による):
 * - ライブ HUD (`full`): "100:00.000" の実幅は約 154.4px で、右
 *   アンカーの行の左端は約 79.6 まで来る。上限近い差分との重なりは
 *   最悪で約 25.2px まで広がるが、半透明グリフ同士の重なりであり
 *   ユニット寸法・画面端の破綻は無い (上記の既知のトレードオフの
 *   延長として許容する)。
 * - 対戦の共有時計 (`time`): 行はユニットの不可視の右端を約 26.5px
 *   超えて左へ伸びるが、最も近い隣接要素まで約 75px の間隔があり
 *   重ならない。ユニットに枠は無いため見た目の破綻も無い。
 * - リプレイ: ライブ表示と同じ表示器・同じ配置のため判定は同一。
 * 破綻するのはリザルト情報ブロックだけであり、そちらの対処は
 * Issue #271 の行フィット (`src/scenes/layout.ts` の
 * `resultInfoRowFitScale`) で行う。本予算とライブ側の寸法は変えない。
 */
export const NIXIE_TIME_ROW_GLYPH_BUDGET = 7

/** 経過時間の秒フィールドの桁数 (60 進数なので常にちょうど 2 桁)。 */
export const TIME_SECONDS_DIGIT_COUNT = 2
/**
 * 経過時間のミリ秒フィールドの桁数 (計測精度そのもの。ミリ秒は
 * 1/1000 秒の測定値であり、3 桁未満では精度が落ち、4 桁目は存在しない)。
 */
export const TIME_MILLISECONDS_DIGIT_COUNT = 3

/**
 * 経過時間を管に並べる文字列へ整形する (純粋関数、Issue #236 で
 * リザルト情報ブロックと形式を統一し、本関数を唯一の定義とした —
 * 旧実装はライブ表示が `MM:SS` / `H:MM:SS`、リザルトが
 * `src/game/mode.ts` の別実装で `M:SS.mmm` と食い違っていた)。
 *
 * 形式は `M:SS.mmm`:
 * - 分: 0 埋めしない・上限なし。分は無制限に増える量であり、60 分を
 *   超えても時に繰り上げない (例: 3,661,001ms → "61:01.001")。
 *   0 埋めは固定幅が必要なフィールドにだけ付けるもので、分は幅が
 *   自然に伸びることが正しい読みになるため付けない。
 * - 秒: {@link TIME_SECONDS_DIGIT_COUNT} 桁 0 埋め (60 進数の
 *   フィールド幅。1 桁だと `:5` のように区切りの直後が揺れる)。
 * - ミリ秒: {@link TIME_MILLISECONDS_DIGIT_COUNT} 桁 0 埋め
 *   (計測精度。タイムアタックの結果はミリ秒までが記録であるため、
 *   ライブ表示でも同じ精度で出す — 表示箇所で精度が違うと同じ
 *   経過時間の読みが食い違う)。
 * - 負値・非有限値は 0 として扱う。小数 ms は切り捨てる。
 */
export function formatElapsedMs(elapsedMs: number): string {
  const total =
    Number.isFinite(elapsedMs) && elapsedMs > 0 ? Math.floor(elapsedMs) : 0
  const minutes = Math.floor(total / 60000)
  const seconds = Math.floor((total % 60000) / 1000)
  const millis = total % 1000
  const ss = String(seconds).padStart(TIME_SECONDS_DIGIT_COUNT, '0')
  const mmm = String(millis).padStart(TIME_MILLISECONDS_DIGIT_COUNT, '0')
  return `${minutes}:${ss}.${mmm}`
}

/**
 * 手数管の桁数 (上限なし表示のとき、Issue #236 で根拠を明文化)。
 *
 * 根拠 (実値域): 手数上限付き問題の上限はソルバ既定
 * (`SOLVER_DEFAULT_MAX_MOVES` = 10) 前後の 2 桁までが通常の範囲で、
 * エンドレス (スコアアタック) でも現実的なランは数百手まで
 * (1 手は空中フェーズ込みで数秒かかり、数十分のランでも 4 桁には
 * 届かない)。よって 3 桁 (0..999) が現実的な上限を覆う最小の幅。
 * 利点と 0 埋めの意味はスコアと同じ (管の本数を固定し、表示が
 * 揺れない)。実手数が超えたら切り捨てずに伸ばす (手数行は
 * スロット幅へグリフを一様縮小して収めるため、ユニット寸法は
 * 変わらない — `nixieRowFitScale` 参照)。
 */
export const MOVES_DIGIT_COUNT = 3

/**
 * 手数を管に並べる文字列へ整形する (純粋関数、Issue #176、#236 で
 * 上限付き形式の 0 埋め規則を統一)。
 *
 * - 上限なし: {@link MOVES_DIGIT_COUNT} 桁 0 埋め (例: 7 → "007")。
 *   スコアと同じく、桁を超えたら切り捨てずに伸ばす。
 * - 手数上限付き (Issue #169 の scoreWithinMoves 問題): 上限が正の
 *   整数で渡されたときだけ `現在/上限` で出す。0 埋めは上限の桁数
 *   に合わせる (例: 上限 10 → "07/10")。根拠: その問題の間は上限が
 *   固定であり、現在手数は上限の桁数までしか意味を持たない —
 *   上限の桁数へ揃えると `/` と上限の位置が 1 手目から最終手まで
 *   動かず、{@link MOVES_DIGIT_COUNT} 桁まで埋めるのは到達しえない
 *   桁 (装飾) になるため付けない。現在手数が上限を超えたら
 *   (通常は起きない) 切り捨てずに伸ばす。
 * - 負値・非有限の手数は 0 として扱う。不正な上限 (0 以下・非整数・
 *   非有限) は「上限なし」として扱う (表示が壊れないための防御)。
 */
export function formatMovesDigits(
  moves: number,
  limit?: number | null
): string {
  const n = Number.isFinite(moves) ? Math.max(0, Math.floor(moves)) : 0
  if (
    limit !== null &&
    limit !== undefined &&
    Number.isInteger(limit) &&
    limit > 0
  ) {
    const width = String(limit).length
    return `${String(n).padStart(width, '0')}/${limit}`
  }
  return String(n).padStart(MOVES_DIGIT_COUNT, '0')
}

/**
 * 連鎖段数管の桁数 (Issue #42 で根拠を明文化、#236 の流儀)。
 *
 * 根拠 (実値域と上限): 1 手の連鎖解決では、各段が盤面のブロックを
 * 少なくとも 1 個消すため、段数は解決開始時点のブロック総数以下に
 * なる。盤面は 5×10 = 50 セルであり、はみ出しセルを足しても現実の
 * 連鎖は 1 桁台 (実プレイ・テストとも数段まで) に収まる。よって
 * 2 桁 (1..99) が現実的な上限を覆う最小の幅である。利点と 0 埋めの
 * 意味はスコア・手数と同じ (管の本数を固定し、表示が揺れない)。
 * 実段数が 2 桁を超えたら切り捨てずに伸ばす。
 */
export const CHAIN_DIGIT_COUNT = 2

/**
 * 連鎖段数が表示対象か (純粋関数、Issue #42)。
 *
 * Issue #42 の指定どおり、表示は段数 1 以上 (連鎖が少なくとも 1 段
 * 成立した) の間だけ出す。`state.chainCount` は ChainRunner が解決
 * 開始時に 0 へ戻し、各段の着地ごとにその段数へ書き込むため、
 * 「0 = その手ではまだ何も消えていない」であり出さない。最終値は
 * 次の手の解決が始まるまで残るため、表示もそれに追従して残る。
 * 負値・非有限値は 0 と同じく表示しない (防御)。
 */
export function shouldShowChain(chainCount: number): boolean {
  return Number.isFinite(chainCount) && Math.floor(chainCount) >= 1
}

/**
 * 連鎖段数を管に並べる文字列へ整形する (純粋関数、Issue #42)。
 *
 * 表示対象でない段数 ({@link shouldShowChain} が false) は null
 * (差分の {@link formatDeltaDigits} と同じ「出さない」契約)。
 * 表示対象では {@link CHAIN_DIGIT_COUNT} 桁 0 埋めにし、桁を
 * 超えたら切り捨てずに伸ばす (スコア・手数と同じ規則)。
 */
export function formatChainDigits(chainCount: number): string | null {
  if (!shouldShowChain(chainCount)) return null
  return String(Math.floor(chainCount)).padStart(CHAIN_DIGIT_COUNT, '0')
}

/**
 * 残ターゲット数管の桁数 (Issue #42 で根拠を明文化、#236 の流儀)。
 *
 * 根拠 (実値域と上限): 残ターゲットは盤面 + はみ出しに残る 7 の
 * 個数 (`countSevens`) である。盤面がすべて 7 でも 50 個であり、
 * はみ出しを足しても 2 桁に収まるのが現実の上限である。よって
 * 2 桁 (0..99) がその上限を覆う最小の幅である。0 も表示する
 * (ターゲットが残り 0 になるのはクリア確定の瞬間であり、その手の
 * 解決が終わるまで「00」として読めることが進捗表示の意味である。
 * 終端遷移はシーン側が行う)。実個数が 2 桁を超えたら切り捨てずに
 * 伸ばす。
 */
export const REMAINING_TARGETS_DIGIT_COUNT = 2

/**
 * 残ターゲット数を管に並べる文字列へ整形する (純粋関数、Issue #42)。
 *
 * {@link REMAINING_TARGETS_DIGIT_COUNT} 桁 0 埋め、桁を超えたら
 * 切り捨てずに伸ばす。負値・非有限値は 0 として扱う (個数は負に
 * ならない前提の防御、スコアと同じ)。出す / 出さないの文脈判定は
 * 本関数ではなく {@link hasRemainingTargets} が担う。
 */
export function formatRemainingTargetsDigits(count: number): string {
  const n = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0
  return String(n).padStart(REMAINING_TARGETS_DIGIT_COUNT, '0')
}

/**
 * そのランにターゲット (消すべき 7) が存在するか (純粋関数、
 * Issue #42)。
 *
 * 判定は PlayerBoard の終了判定の分岐と一致させる
 * (`finishRunIfDecided`: 問題目標が設定されていればタイムアタック
 * 判定ではなく問題目標で決着する):
 * - 問題目標が設定されているランでは、目標が `clearTargets` の
 *   ときだけターゲットが存在する (`make777` / `scoreWithinMoves`
 *   の問題では 7 の残数は目標ではないため出さない)。
 * - 問題目標が無いランでは、タイムアタック (= お題ゲーム、
 *   Issue #148) のときだけターゲットが存在する。スコアアタック
 *   では 7 は通常ブロック (得点源) でしかないため出さない。
 *
 * @param isTimeAttackMode その state がタイムアタックか
 *   (`src/game/mode.ts` の `isTimeAttack` の結果を渡す。本モジュールは
 *   mode.ts から再エクスポートされる側のため、循環を避けて真偽値で受ける)。
 * @param problemGoalType 問題目標の種別 (未設定なら null)。
 */
export function hasRemainingTargets(
  isTimeAttackMode: boolean,
  problemGoalType: string | null | undefined
): boolean {
  if (problemGoalType !== null && problemGoalType !== undefined) {
    return problemGoalType === 'clearTargets'
  }
  return isTimeAttackMode
}

/**
 * 差分 (`+N`) を管に並べる文字列へ整形する (純粋関数、Issue #236 で
 * 呼び出し側の直書きからここへ一本化)。
 *
 * 差分は 0 埋めしない。根拠: 差分は数秒だけ出る一時的な加点表示で
 * 左寄せであり、その右端にアンカーされる要素は無い (経過時間は
 * ユニットの右端アンカーで、幅の予算はレイアウト側が
 * {@link DELTA_DIGIT_COUNT} で別に確保している)。固定幅にする
 * 利点が無い桁を 0 で埋めると `+00180` のように一目で大きさが
 * 読めなくなるため、素の数で出す。負値・非有限値は加点ではない
 * ので null (表示しない)。
 */
export function formatDeltaDigits(gain: number): string | null {
  if (!Number.isFinite(gain) || gain <= 0) return null
  return `+${Math.floor(gain)}`
}

/**
 * 手数管のグリフ高さ [px] (scale = 1 のとき、Issue #176)。
 *
 * full 表示では手数はスコア行の左端の空き (右寄せスコアの左側) に
 * 小さい管として置くため、小表示行 (22px) より一段小さい 18px とする。
 * この高さでは通常形 3 桁 (約 38.9px) はスコア行の空き (ユニット幅 −
 * パディング − スコア行幅 = 約 50.0px) の内側に収まる。上限形
 * "07/10" (約 60.4px、Issue #236 で現在手数を上限の桁数へ 0 埋め
 * するようになって 1 桁増えた) は空きを超えるため、描画側が
 * `nixieRowFitScale` でグリフを一様に縮小して空きへ収める
 * (文字列は切り捨てない・ユニット寸法は変えない)。対戦コンパクト (score) では
 * スコア行に空きが無いため、手数は小表示行の高さ (22px × scale) で
 * 小表示行の右端に置く (レイアウトは {@link nixieUnitLayout} 参照)。
 */
export const NIXIE_MOVES_GLYPH_HEIGHT_PX = 18

/** 差分 (`+N`) の表示窓 [ms]。加点から この時間だけ小さい管に出す。 */
export const DELTA_VISIBLE_MS = 3000
/** 差分表示のフェードイン [ms]。 */
export const DELTA_FADE_IN_MS = 120
/** 差分表示のフェードアウト [ms] (表示窓の末尾で使う)。 */
export const DELTA_FADE_OUT_MS = 600

/**
 * 差分表示の状態 (ランタイム状態、GameState には入れない)。
 *
 * `value` は表示中の加点合計、`shownAtMs` は最後の加点を反映した時刻
 * (表示側の蓄積時計。壁時計ではない)。
 */
export interface ScoreDelta {
  value: number
  shownAtMs: number
}

/**
 * 加点を差分表示へ反映する (純粋関数)。
 *
 * - 表示窓の内側で次の加点が来たら合算し、窓をその時点から張り直す
 *   (連鎖の各段が個別に点滅せず、連鎖全体の加点として読める)。
 * - 窓が切れていたら新しい差分として始める。
 * - 加点が 0 以下・非有限なら状態を変えない。
 */
export function deltaAfterGain(
  prev: ScoreDelta | null,
  gain: number,
  nowMs: number
): ScoreDelta | null {
  if (!Number.isFinite(gain) || gain <= 0) return prev
  if (prev !== null && isDeltaVisible(prev, nowMs)) {
    return { value: prev.value + gain, shownAtMs: nowMs }
  }
  return { value: gain, shownAtMs: nowMs }
}

// ----------------------------------------------------------------------
// 質感の調整 (Issue #177、Issue #188 で新原画に合わせて再調整):
// 数字の濃さ・微妙な明滅 (ユニット背後の影は Issue #241 で撤去)
//
// いずれも描画だけの処理で、レイアウト寸法・表示文字列・差分の窓には
// 一切触れない。パラメータはすべてここに名前付き定数として置き、
// 計算は純粋関数にする (時刻は引数 `nowMs` で注入する。壁時計・乱数には
// 依存しない)。
// ----------------------------------------------------------------------

/**
 * 数字グリフの色利得 (Issue #177 で導入、Issue #188 で中立化)。
 *
 * #177 では旧原画の痩せた中間調を補うため 1.18 を掛けていたが、
 * Issue #188 で原画自体を「太く明るいフィラメント数字・メッシュは
 * 極薄」の読みやすさ優先アートへ作り替えたため、描画時の持ち上げは
 * 不要になり 1.0 (無補正) へ戻した。定数自体は残す: 将来アート側の
 * 濃さを再調整する必要が出たら、直す場所はここ 1 か所にする。
 */
export const NIXIE_DIGIT_COLOR_GAIN = 1.0

/**
 * 数字グリフの alpha 利得 (Issue #177 で導入、Issue #188 で中立化)。
 * 輝度→alpha のグリフでは alpha がそのままフィラメントの太さ・濃さに
 * なるため、#177 では 1.35 と強めに掛けていた。#188 の新原画は最初
 * から太く描かれているため、こちらも 1.0 (無補正) へ戻した
 * ({@link NIXIE_DIGIT_COLOR_GAIN} と同じく、再調整の入口として残す)。
 */
export const NIXIE_DIGIT_ALPHA_GAIN = 1.0

/** ColorMatrix (4×5 = 20 要素、行優先) のタプル型。Pixi の `ColorMatrix` と同形。 */
export type NixieColorMatrix = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
]

/**
 * 数字グリフ強化用の ColorMatrix (4×5、行優先) を返す (純粋関数)。
 * RGB は {@link NIXIE_DIGIT_COLOR_GAIN} 倍、alpha は
 * {@link NIXIE_DIGIT_ALPHA_GAIN} 倍し、オフセットは持たない
 * (黒い部分を持ち上げて管全体が白むことを避けるため)。
 */
export function nixieDigitStrengthMatrix(): NixieColorMatrix {
  const c = NIXIE_DIGIT_COLOR_GAIN
  const a = NIXIE_DIGIT_ALPHA_GAIN
  return [c, 0, 0, 0, 0, 0, c, 0, 0, 0, 0, 0, c, 0, 0, 0, 0, 0, a, 0]
}

/**
 * 明滅の振幅 (Issue #177 で導入、Issue #188 で縮小)。倍率は 1 ± この
 * 値の範囲に収まる。実物のニキシー管の小さな明るさの揺らぎを狙う
 * 値で、目障りにならないよう数 % に抑える。#188 の新原画は太く明るく
 * なり揺らぎが目に付きやすくなったため、読みやすさを優先して
 * 0.035 → 0.02 へ弱めた (質感としての明滅は残すが、数字の読みを
 * 邪魔しない側へ寄せる判断)。
 */
export const NIXIE_FLICKER_AMPLITUDE = 0.02

/** 明滅の主成分の角速度 [rad/ms]。周期は約 570ms。 */
export const NIXIE_FLICKER_RATE_RAD_PER_MS = 0.011

/**
 * 明滅の副成分の角速度 = 主成分 × この比率。非整数比にすることで
 * 単純な正弦波の繰り返しに見えず、揺らぎとして読めるようにする。
 */
export const NIXIE_FLICKER_SECONDARY_RATE_RATIO = 2.33

/** 明滅の副成分の重み (主成分の重みは 1 − これ)。 */
export const NIXIE_FLICKER_SECONDARY_WEIGHT = 0.3

/**
 * 明滅の副成分の位相倍率 (桁位相に対する倍率)。副成分の位相を主成分の
 * ちょうど 2 倍にずらし、両成分が同じ位相で重なって単調な合成波に
 * ならないようにする。
 */
export const NIXIE_FLICKER_SECONDARY_PHASE_FACTOR = 2

/**
 * 桁ごとの位相ずらし [rad/桁] (Issue #177)。桁の添字 × この値だけ
 * 位相をずらし、全桁が同期して明滅する人工感を避ける (実物の
 * 個体差の模倣)。位相は添字だけから決まる決定的な値で、乱数は使わない。
 */
export const NIXIE_FLICKER_PHASE_STEP_RAD = 2.4

/**
 * 時刻 `nowMs`・桁添字 `glyphIndex` における明滅の明るさ倍率 (純粋関数)。
 *
 * - 主成分と副成分の正弦波の重み付き和で、時間平均はちょうど 1.0
 *   (正弦波の平均 0)、範囲は 1 ± {@link NIXIE_FLICKER_AMPLITUDE}。
 * - 時刻は表示器の蓄積時計 (シーン層が `update` で進める `nowMs`) を
 *   注入する。壁時計・乱数には依存しないため単体テストで固定できる。
 * - 非有限な時刻は 1 (明滅なし) として扱う。桁添字は 0 以上の整数へ
 *   正規化する。
 * - 差分行では行のフェード alpha にこの倍率を乗算して合成する
 *   (フェードを置き換えない)。
 */
export function nixieFlickerAt(nowMs: number, glyphIndex: number): number {
  if (!Number.isFinite(nowMs)) return 1
  const index = Number.isFinite(glyphIndex)
    ? Math.max(0, Math.floor(glyphIndex))
    : 0
  const phase = index * NIXIE_FLICKER_PHASE_STEP_RAD
  const w = NIXIE_FLICKER_RATE_RAD_PER_MS
  const primary = Math.sin(nowMs * w + phase)
  const secondary = Math.sin(
    nowMs * w * NIXIE_FLICKER_SECONDARY_RATE_RATIO +
      phase * NIXIE_FLICKER_SECONDARY_PHASE_FACTOR
  )
  const wave =
    primary * (1 - NIXIE_FLICKER_SECONDARY_WEIGHT) +
    secondary * NIXIE_FLICKER_SECONDARY_WEIGHT
  return 1 + NIXIE_FLICKER_AMPLITUDE * wave
}

/** 差分が `nowMs` 時点で表示中か (純粋関数)。 */
export function isDeltaVisible(
  delta: ScoreDelta | null,
  nowMs: number
): boolean {
  if (delta === null || delta.value <= 0) return false
  const age = nowMs - delta.shownAtMs
  return age >= 0 && age < DELTA_VISIBLE_MS
}

/**
 * 差分表示の不透明度 (純粋関数)。表示窓の外では 0、入り際は
 * {@link DELTA_FADE_IN_MS} で立ち上がり、末尾 {@link DELTA_FADE_OUT_MS}
 * で消えていく。
 */
export function deltaAlphaAt(delta: ScoreDelta | null, nowMs: number): number {
  if (!isDeltaVisible(delta, nowMs) || delta === null) return 0
  const age = nowMs - delta.shownAtMs
  const fadeIn = Math.min(1, age / DELTA_FADE_IN_MS)
  const fadeOut = Math.min(1, (DELTA_VISIBLE_MS - age) / DELTA_FADE_OUT_MS)
  return Math.max(0, Math.min(fadeIn, fadeOut))
}

// ----------------------------------------------------------------------
// 表示ユニットの寸法 (純粋関数)
// ----------------------------------------------------------------------

/**
 * グリフ (数字・記号) のアスペクト比 (幅 / 高さ)。
 *
 * 後処理スクリプト `tools/make-nixie-assets.py` が全グリフを 96×144 の
 * 共通キャンバスへ揃えるため、テクスチャ寸法に依存せずこの定数で
 * 配置計算が完結する。キャンバス寸法を変えたらここも合わせること。
 */
export const NIXIE_GLYPH_ASPECT = 96 / 144

/**
 * ニキシー数字グリフのフィラメントコア (発光線の芯) がグリフスロット
 * (96×144 共通キャンバス) 幅に占める右端の比率 (Issue #258)。
 *
 * 測定の出所: グリフ原画 PNG を画素実測すると、数字グリフの
 * フィラメントコア (alpha ≥ 128) は x = 69–70 で終わる、すなわち
 * 右端はスロット幅の 70/96。`src/scenes/layout.ts` のリザルト情報
 * 導出 (`RESULT_INFO_DIGIT_FILAMENT_END_RATIO`) も同じ実測値を
 * 使っており、本定数を正典としてそちらはここから導出する
 * (値が 2 か所でずれないようにするため)。
 */
export const NIXIE_DIGIT_FILAMENT_END_RATIO = 70 / 96

/**
 * ニキシー数字グリフ `0` のフィラメントコア (発光線の芯) の幅が
 * グリフスロット (96×144 共通キャンバス) 幅に占める比率 (Issue #266)。
 *
 * 測定の出所: `nixie-digit-0.png` を画素実測すると、フィラメントコア
 * (alpha ≥ 128) は x = 26..70、すなわちコア幅はスロット幅の 44/96。
 * 右アンカー行同士で右端の桁 `0` の中心同士が一致するように揃える
 * (ユーザーの基準「右端の桁0同士が並んだときに0の中心に同じ中心が
 * くるように」) ための基礎値として使う。
 */
export const NIXIE_DIGIT_FILAMENT_CORE_WIDTH_RATIO = 44 / 96

/** * ニキシーグリフのフィラメントインクがグリフセル幅に占める左端の
 * 開始位置の比率 (Issue #271 で実測)。
 *
 * 測定の出所: グリフ原画 `src/assets/nixie-*.png` (96×144 共通
 * キャンバス) を画素実測した (フィラメントコアの判定は右端比率と
 * 同じ alpha > 200 かつ R > 100)。インクの左端は、数字 '0'・
 * '2'・'3'・'5'・'6'・'9' は x = 28、数字 '4'・'7'・'8' は
 * x = 27、数字 '1' は x = 36、':' は x = 42 であった。
 * '.' は自身の細セル ({@link NIXIE_DOT_GLYPH_WIDTH_RATIO} 倍幅) の
 * 内側で x = 42 相当 (細セル幅に対する比率も 42/96)。
 * 右端比率 ({@link NIXIE_DIGIT_FILAMENT_END_RATIO}) が全数字共通の
 * 最悪値 1 本で足りたのに対し、左端はグリフごとに異なるため、
 * 先頭グリフのインク開始位置を要する導出 (リザルト情報ブロックの
 * 行フィット、Issue #271) はグリフ別の本定数群を使う。
 */
/** 数字グリフ ('0'・'2'・'3'・'5'・'6'・'9') のインク左端比率 = 28/96。 */
export const NIXIE_DIGIT_INK_START_RATIO = 28 / 96
/** 数字グリフ ('4'・'7'・'8') のインク左端比率 = 27/96。 */
export const NIXIE_DIGIT_478_INK_START_RATIO = 27 / 96
/** 数字 '1' のインク左端比率 = 36/96 ('1' は細い字形で内側から始まる)。 */
export const NIXIE_DIGIT_ONE_INK_START_RATIO = 36 / 96
/** ':' グリフのインク左端比率 = 42/96。 */
export const NIXIE_COLON_INK_START_RATIO = 42 / 96
/** '.' グリフのインク左端比率 = 42/96 (自身の細セル幅に対する比率)。 */
export const NIXIE_DOT_INK_START_RATIO = 42 / 96

/**
 * グリフ `ch` を高さ `glyphHeightPx` で描いたときの、セル左端から
 * フィラメントインク開始位置までの内側余白 [px] (純粋関数、
 * Issue #271)。
 *
 * 実測のあるグリフ (数字・':'・'.') は上記の実測比率から求める
 * ('.' は細セル幅に比率を掛ける)。実測の無いグリフ ('/'・'+' 等) は
 * 0 を返す: 内側余白を 0 と置くのは、インク開始位置を使う拘束
 * (行フィット) にとって保守側 (必要以上に縮める側) であり、
 * 実測の無い値を推定で置かないための規則である。
 */
export function nixieGlyphInkStartInsetPx(
  ch: string,
  glyphHeightPx: number
): number {
  const full = glyphHeightPx * NIXIE_GLYPH_ASPECT
  if (ch >= '0' && ch <= '9') {
    return (
      full *
      (ch === '1'
        ? NIXIE_DIGIT_ONE_INK_START_RATIO
        : ch === '4' || ch === '7' || ch === '8'
          ? NIXIE_DIGIT_478_INK_START_RATIO
          : NIXIE_DIGIT_INK_START_RATIO)
    )
  }
  if (ch === ':') return full * NIXIE_COLON_INK_START_RATIO
  if (ch === '.') {
    return full * NIXIE_DOT_GLYPH_WIDTH_RATIO * NIXIE_DOT_INK_START_RATIO
  }
  return 0
}

/**
 * 行文字列の先頭グリフのインク内側余白 [px] (純粋関数、Issue #271)。
 * 空文字列は 0。右アンカー行では「行幅 − 本値」が、行の右端 (セル
 * 右端) から先頭インク開始位置までの距離 (インク・スパン) になる。
 */
export function nixieRowLeadingInkInsetPx(
  text: string,
  glyphHeightPx: number
): number {
  if (text.length <= 0) return 0
  return nixieGlyphInkStartInsetPx(text[0], glyphHeightPx)
}

/**
 * 右アンカー行の右寄せ補正量 [px] (純粋関数、Issue #258)。
 *
 * 行をスロット右端でアンカーすると、末尾グリフのフィラメントコアは
 * スロット右端から `末尾スロット幅 × (1 − 70/96)` だけ内側 (左) で
 * 終わる。この内側余白はグリフ高さに比例するため、行ごとに高さが
 * 違うとコアの右端が揃わない (ユーザーの指摘「スコアが左に寄り
 * すぎ。右端からの間隔は揃えて」)。右アンカー行はこの補正量だけ
 * 右へずらし、コアの右端そのものをアンカー位置へ一致させる。
 *
 * 末尾グリフのスロット幅は既存の細グリフ規則に従う: `/` は
 * {@link NIXIE_SLASH_GLYPH_WIDTH_RATIO}、`.` は
 * {@link NIXIE_DOT_GLYPH_WIDTH_RATIO}、それ以外は通常幅
 * (`glyphHeightPx × {@link NIXIE_GLYPH_ASPECT}`)。空文字列は 0。
 */
export function nixieFilamentCoreRightCompensationPx(
  text: string,
  glyphHeightPx: number
): number {
  if (text.length <= 0) return 0
  const last = text[text.length - 1]
  const full = glyphHeightPx * NIXIE_GLYPH_ASPECT
  const slotWidth =
    last === '/'
      ? full * NIXIE_SLASH_GLYPH_WIDTH_RATIO
      : last === '.'
        ? full * NIXIE_DOT_GLYPH_WIDTH_RATIO
        : full
  return slotWidth * (1 - NIXIE_DIGIT_FILAMENT_END_RATIO)
}

/**
 * 右アンカー行を基準行に対して右端桁の中心で揃えるためのずらし量
 * [px] (純粋関数、Issue #266)。
 *
 * フィラメントコアの幅はグリフ高さに比例するため、右端 (コア右端)
 * で揃えると小さい行の右端桁の中心は大きい基準行の中心より右へ
 * 寄って見える (錯覚)。基準行の高さ `referenceGlyphHeightPx` と
 * 対象行の高さ `glyphHeightPx` から、コア幅
 * `coreW(h) = h × {@link NIXIE_GLYPH_ASPECT} ×
 * {@link NIXIE_DIGIT_FILAMENT_CORE_WIDTH_RATIO}` の差の半分だけ
 * 対象行を左へずらすと、両行の右端桁 `0` の中心が一致する。
 * 戻り値はその左ずらし量 (符号付き、高さが等しければ 0)。
 * 本規則は大きさの違う右アンカー行について Issue #258 の右端揃えを
 * 置き換えるもので、#258 のコア実測値自体が基礎として残る。
 */
export function nixieFilamentCoreCentreAlignmentShiftPx(
  referenceGlyphHeightPx: number,
  glyphHeightPx: number
): number {
  const coreW = (h: number) =>
    h * NIXIE_GLYPH_ASPECT * NIXIE_DIGIT_FILAMENT_CORE_WIDTH_RATIO
  return (coreW(referenceGlyphHeightPx) - coreW(glyphHeightPx)) / 2
}

/** グリフ間の間隔 = グリフ高さ × この比率。 */
export const NIXIE_GLYPH_GAP_RATIO = 0.08

/** `/` グリフの幅 = 通常グリフ幅 × この比率 (細いグリフ、Issue #176)。 */
export const NIXIE_SLASH_GLYPH_WIDTH_RATIO = 0.55

/**
 * `.` グリフの幅 = 通常グリフ幅 × この比率 (細いグリフ、Issue #228)。
 * 小数点はドット 1 点だけの記号なので、管 1 本分の幅で並べると
 * 間延びする。`/` と同じ考え方で細く数える (描画側と必ず一致させる)。
 */
export const NIXIE_DOT_GLYPH_WIDTH_RATIO = 0.45

/**
 * 補助行 (連鎖・残ターゲット、Issue #42) のグリフ高さ [px]
 * (scale = 1 のとき)。
 *
 * 補助行は副次的な読み出しであり、主表示 (40px) ・小表示行 (22px)
 * より一段小さい、手数管 ({@link NIXIE_MOVES_GLYPH_HEIGHT_PX} =
 * 18px) と同じ段に置く。手数と同じ高さにすることで、副次読み出しの
 * 段位がユニット内で 1 種類に揃う。
 */
export const NIXIE_AUX_GLYPH_HEIGHT_PX = 18
/** 補助行と小表示行の間隔 [px] (scale = 1 のとき)。スコア行と小表示行の間隔 ({@link NIXIE_ROW_GAP_PX}) と同じピッチ。 */
export const NIXIE_AUX_ROW_GAP_PX = 5
/**
 * 補助行の識別ラベルのフォントサイズ [px] (scale = 1 のとき、
 * Issue #42)。
 *
 * リザルト情報ブロックの識別ラベル (13px / グリフ 48px、比率
 * ≈0.27) より比率は大きい (≈0.56): ライブ表示のラベルは補助行の
 * グリフ (18px) と並ぶ小さな添え字であり、13px 比率のままでは
 * 6px 台になって読めない。10px は scale 1 で読める最小級として
 * 置き、対戦コンパクト (scale 0.62) では 6.2px になるが、ラベルは
 * 数字の識別補助であり数字自体は管グリフで読む設計のため許容する
 * (リザルトのラベルが「静かな添え字」であるのと同じ役割分担)。
 */
export const NIXIE_AUX_LABEL_FONT_SIZE_PX = 10
/** 連鎖ラベルの表示文言 (英語固定、Issue #42。DESIGN.md §3 の識別ラベル例外)。 */
export const NIXIE_CHAIN_LABEL = 'CHAIN'
/**
 * 残ターゲットラベルの表示文言 (英語固定、Issue #42。同上。
 * Issue #328 で `TARGET` から `QUOTA` へ変更 — 的ではなくノルマ
 * という kako の指摘による)。
 */
export const NIXIE_TARGETS_LABEL = 'QUOTA'
/**
 * 連鎖ラベルのスロット幅 [px] (scale = 1 のとき、Issue #42)。
 *
 * ラベル実幅の計測に依存せず固定スロットで数字の開始位置を決める
 * (BackButton のラベル幅と同じ流儀)。見積り: 共有ゴシック 10px・
 * 字間 1px で `CHAIN` は約 35px (英大文字の平均字幅 ≈0.64em、
 * `I` は細い) であり、スロットはそれに約 1 割の余裕を見た値。
 * 数字の開始位置はこのスロットで固定されるため、フォント計測の
 * 揺れで数字が動くことはない。
 */
export const NIXIE_CHAIN_LABEL_SLOT_WIDTH_PX = 38
/**
 * 残ターゲットラベルのスロット幅 [px] (scale = 1 のとき、Issue #42、
 * Issue #328 でラベル変更に合わせて付け直し)。
 *
 * 導出は連鎖側と同じ: 共有ゴシック 10px・字間 1px で、英大文字の
 * 平均字幅 ≈0.64em (6.4px) を基準に `QUOTA` (5 文字) を見積もる。
 * 基準だけなら 5 × 6.4 = 32.0px だが、`Q` と `O` は広い字で
 * それぞれ ≈0.78em と見て平均より約 1.4px ずつ上乗せし (+2.8px)、
 * 字間 1px × 4 か所 = 4px を加えると実幅は約 38.8px ≈ 39px になる
 * (連鎖側 `CHAIN` が細い `I` を含んで約 35px なのに対し、こちらは
 * 広い字 2 つを含み細い字が無い分だけ大きい)。スロットはそれに
 * 約 1 割の余裕を見た値 (39 × 1.1 ≈ 42.9 → 43)。
 * 残ターゲット側は数字が右アンカーで、ラベルは数字の左端
 * から {@link NIXIE_AUX_LABEL_GAP_PX} だけ離して右寄せで置かれる
 * ため、本スロットは配置ではなく「右クラスタの占有幅」として
 * 補助行が内容幅に収まることの検証 (レイアウト計算のコメントと
 * テスト) に使う予算である。
 */
export const NIXIE_TARGETS_LABEL_SLOT_WIDTH_PX = 43
/** 識別ラベルと数字の間隔 [px] (scale = 1 のとき、Issue #42)。 */
export const NIXIE_AUX_LABEL_GAP_PX = 5

/** 主表示 (合計スコア) のグリフ高さ [px] (scale = 1 のとき)。 */
export const NIXIE_SCORE_GLYPH_HEIGHT_PX = 40
/** 小表示 (差分・経過時間) のグリフ高さ [px] (scale = 1 のとき)。 */
export const NIXIE_SMALL_GLYPH_HEIGHT_PX = 22
/** ユニットの左右パディング [px] (scale = 1 のとき)。 */
export const NIXIE_PAD_X_PX = 8
/** ユニットの上パディング [px] (scale = 1 のとき)。 */
export const NIXIE_PAD_TOP_PX = 4
/** スコア行と小表示行の間隔 [px] (scale = 1 のとき)。 */
export const NIXIE_ROW_GAP_PX = 5
/** 差分と経過時間の間隔 [px] (scale = 1 のとき、full 表示の下行)。 */
export const NIXIE_SMALL_ROW_GAP_PX = 16

/**
 * 差分表示の桁数予算 (`+` + 5 桁、レイアウト幅の見積もり専用)。
 *
 * 根拠 (実値域、Issue #236): 1 手の加点は #166 の式と 5×10 盤面
 * から現実的には数万点まで (例: 77777 を 2 段目で消すと 18,000)。
 * `deltaAfterGain` は表示窓 (3 秒) の内側に来た加点を連鎖の境界を
 * 越えても合算するため表示値は 1 手分を超えうるが、現実的な連鎖
 * 全体の合計でも 5 桁 (99,999) に収まる。よって 5 桁が幅の予算と
 * して妥当な上限であり、これを超える極端なケースでは行が時間行側
 * へ伸びるだけで切り捨てはしない (合計スコアと同じ規則)。
 * 差分文字列自体は 0 埋めしない ({@link formatDeltaDigits} 参照) —
 * 本定数は文字列の桁数ではなく、ユニット幅を決める予算である。
 */
export const DELTA_DIGIT_COUNT = 5

/**
 * 表示モード。
 * - `full`: スコア + 差分 + 手数 + 経過時間 (シングルプレイ、Issue #176 で手数追加)。
 * - `score`: スコア + 差分 + 手数のみ (対戦の各プレイヤー用コンパクト表示)。
 * - `time`: 経過時間のみ (対戦の共有時計)。
 */
export type NixieDisplayMode = 'full' | 'score' | 'time'

/** グリフ `count` 本を高さ `glyphHeightPx` で並べたときの行幅 [px]。 */
export function nixieRowWidthPx(count: number, glyphHeightPx: number): number {
  if (count <= 0) return 0
  const glyphW = glyphHeightPx * NIXIE_GLYPH_ASPECT
  const gap = glyphHeightPx * NIXIE_GLYPH_GAP_RATIO
  return count * glyphW + (count - 1) * gap
}

/**
 * 手数文字列を高さ `glyphHeightPx` で並べたときの自然な行幅 [px]
 * (純粋関数、Issue #176)。`/` は細いグリフとして数えるため、
 * 描画側 (`GlyphRow`) の幅計算と必ず一致する。
 */
export function nixieMovesRowWidthPx(
  text: string,
  glyphHeightPx: number
): number {
  if (text.length <= 0) return 0
  const glyphW = glyphHeightPx * NIXIE_GLYPH_ASPECT
  const gap = glyphHeightPx * NIXIE_GLYPH_GAP_RATIO
  let width = 0
  for (const ch of text) {
    width += ch === '/' ? glyphW * NIXIE_SLASH_GLYPH_WIDTH_RATIO : glyphW
  }
  return width + (text.length - 1) * gap
}

/**
 * 任意の行文字列を高さ `glyphHeightPx` で並べたときの自然な行幅
 * [px] (純粋関数、Issue #271)。
 *
 * 描画側 (`GlyphRow`) の幅計算と必ず一致する: 通常グリフは
 * 高さ × {@link NIXIE_GLYPH_ASPECT}、'/' は
 * {@link NIXIE_SLASH_GLYPH_WIDTH_RATIO} 倍、'.' は
 * {@link NIXIE_DOT_GLYPH_WIDTH_RATIO} 倍の細グリフとして数え、
 * グリフ間に高さ × {@link NIXIE_GLYPH_GAP_RATIO} の間隔を挟む。
 * {@link nixieMovesRowWidthPx} は手数専用で '.' を扱わないため、
 * 時間文字列 (`M:SS.mmm`) の幅が要る導出はこちらを使う (手数側の
 * 既存関数の挙動は変えない)。
 */
export function nixieRowTextWidthPx(
  text: string,
  glyphHeightPx: number
): number {
  if (text.length <= 0) return 0
  const glyphW = glyphHeightPx * NIXIE_GLYPH_ASPECT
  const gap = glyphHeightPx * NIXIE_GLYPH_GAP_RATIO
  let width = 0
  for (const ch of text) {
    width +=
      ch === '/'
        ? glyphW * NIXIE_SLASH_GLYPH_WIDTH_RATIO
        : ch === '.'
          ? glyphW * NIXIE_DOT_GLYPH_WIDTH_RATIO
          : glyphW
  }
  return width + (text.length - 1) * gap
}

/**
 * 自然幅 `naturalWidthPx` の行を利用可能幅 `availableWidthPx` へ
 * 収めるための一様スケール (純粋関数、Issue #176)。
 *
 * 自然に収まるときは必ず 1 (グリフ高さは設計値のまま)。収まらない
 * ときだけ `available / natural` を返し、文字列自体は切り捨てない。
 * 幅が不正 (非有限・0 以下) な場合は 1 を返して等倍に倒す。
 */
export function nixieRowFitScale(
  naturalWidthPx: number,
  availableWidthPx: number
): number {
  if (
    !Number.isFinite(naturalWidthPx) ||
    !Number.isFinite(availableWidthPx) ||
    naturalWidthPx <= 0 ||
    availableWidthPx <= 0
  ) {
    return 1
  }
  if (naturalWidthPx <= availableWidthPx) return 1
  // 浮動小数の丸めで縮小後の幅が利用可能幅を僅かに超えないよう、
  // 比へ 1e-9 の余裕を持たせる (見た目には影響しない量)。
  return (availableWidthPx / naturalWidthPx) * (1 - 1e-9)
}

/** 表示ユニットのレイアウト一式 (ユニット左上原点、scale 適用済み)。 */
export interface NixieUnitLayout {
  width: number
  height: number
  /** 左右パディング [px]。 */
  padX: number
  /** スコア行 (mode が 'time' のときは null)。 */
  scoreRow: { y: number; height: number } | null
  /** 小表示行 (差分・経過時間)。 */
  smallRow: { y: number; height: number }
  /**
   * 手数行 (Issue #176、mode が 'time' のときは null)。
   * full ではスコア行の左端の空きに置く小さい管の行 (y はスコア行の
   * 下端揃え)、score では小表示行と同じ行・同じ高さ (右端に置く)。
   */
  movesRow: { y: number; height: number } | null
  /**
   * 手数行が使える幅 [px] (Issue #176、mode が 'time' のときは null)。
   * - full: 手数行の左原点 (padX) からスコア行 (6 桁) の左端まで。
   *   これは 6 桁スコアを前提とした基準値であり、実際のスコアが
   *   7 桁以上へ伸びるとスコア行は右アンカーのまま左へ伸びるため、
   *   描画側は {@link nixieMovesAvailableWidth} で現在のスコア文字列に
   *   応じた実効幅へ読み替える。手数の桁が伸びてこの幅を超えたら、
   *   描画側はグリフを一様に縮小してこの幅へ収める
   *   (ユニット寸法は変えない)。
   * - score: ユニットの内容幅いっぱい (幅 − 両パディング)。右寄せの
   *   手数行がユニットの外へはみ出さないための上限。
   */
  movesAvailableWidth: number | null
  /**
   * 補助行 (連鎖・残ターゲット、Issue #42、mode が 'time' のときは
   * null)。小表示行の下に {@link NIXIE_AUX_ROW_GAP_PX} を空けて置く
   * 第 3 行であり、ユニットの高さはこの行の下端までになる (台座撤去
   * 後の「ユニットの高さは最下行の下端」という Issue #241 の規則を
   * 最下行の差し替えとして維持する)。'time' (対戦共有時計) は連鎖・
   * 残ターゲットを持たない (各プレイヤーのコンパクト側が持つ、手数と
   * 同じ分担) ため null で高さも従来通り。
   */
  auxRow: { y: number; height: number } | null
  /**
   * 連鎖数字の左端 x [px] (Issue #42、mode が 'time' のときは null)。
   * 左パディング + 連鎖ラベルのスロット + ラベル間隔。ラベル自体は
   * スロット内に左寄せで描かれる。
   */
  auxChainDigitsX: number | null
}

/**
 * 表示ユニットのレイアウトを計算する (純粋関数)。
 *
 * 構図 (上から): スコア行 → 小表示行 (左に差分、右に経過時間) →
 * 補助行 (左に連鎖、右に残ターゲット、Issue #42、'time' 以外)。
 * ユニットの高さは最下行の下端まで (Issue #241 で台座を撤去し、
 * グリフが背景の上に直接光る構図にした。Issue #42 で最下行は
 * 補助行になったが、規則自体は同じ)。
 * - `full`: 幅はスコア行 (6 桁) が決める。下行は差分 (+5 桁) と
 *   経過時間 ({@link NIXIE_TIME_ROW_GLYPH_BUDGET} グリフ分の予算) を
 *   両端に置くため、その合計幅も下限になる (10 分以上で時間行が
 *   左へ伸びても、差分が空なら重ならない)。
 * - `score`: 下行は差分だけ (経過時間なし)。
 * - `time`: 経過時間だけの 1 行ユニット。スコア行は無い。幅は `full`
 *   と同じく時間行の予算で見積もる。
 * 寸法はすべて scale 倍される (対戦のコンパクト表示用)。
 */
export function nixieUnitLayout(
  scale: number,
  mode: NixieDisplayMode
): NixieUnitLayout {
  const s = scale
  const padX = NIXIE_PAD_X_PX * s
  const padTop = NIXIE_PAD_TOP_PX * s
  const scoreH = NIXIE_SCORE_GLYPH_HEIGHT_PX * s
  const smallH = NIXIE_SMALL_GLYPH_HEIGHT_PX * s

  const scoreRowWidth = nixieRowWidthPx(SCORE_DIGIT_COUNT, scoreH)
  const deltaRowWidth = nixieRowWidthPx(DELTA_DIGIT_COUNT + 1, smallH)
  // 経過時間行の幅予算 (Issue #236): ユニット幅を見積もるための予算
  // であり、正典形式 "M:SS.mmm" の実幅の上限ではない。9:59.999 の
  // 実幅は `.` が細いグリフ (NIXIE_DOT_GLYPH_WIDTH_RATIO = 0.45 本分)
  // でも予算を scale 1 で約 8.4px 超えるため、'time' 単独ユニット
  // では行の右端が約 0.36px はみ出し (パディングがほぼ吸収、
  // サブピクセルにつき許容)、full では 10 分以上で左へ伸びた時間行が
  // 上限近い差分と表示窓の間だけ重なりうる (詳細は
  // NIXIE_TIME_ROW_GLYPH_BUDGET のドキュメント参照)。いずれも
  // 切り捨てはせず、ユニット寸法も変えない。
  const timeRowMaxWidth = nixieRowWidthPx(NIXIE_TIME_ROW_GLYPH_BUDGET, smallH)

  // 手数 (Issue #176) は既存の空きへ置くため、ユニットの幅は
  // Issue #109 の寸法から変えない (高さは Issue #241 の台座撤去で
  // 小表示行の下端までになった):
  // - full: スコア行は右寄せで、その左側には「内容幅 − スコア行幅」
  //   ぶんの空きがある。手数はそこへ小さい管
  //   (NIXIE_MOVES_GLYPH_HEIGHT_PX) でスコア行の下端に揃えて置く。
  // - score (対戦コンパクト): スコア行に空きは無いが、小表示行は差分
  //   だけが左にあり右側が空いている (経過時間は共有ユニット側)。
  //   手数は小表示行の右端へ小表示と同じ高さで置き、差分 + 間隔 +
  //   手数 (3 桁) の合計はスコア行幅以下に収まるため幅は変わらない。
  // - time: 手数は持たない (各プレイヤーのコンパクト側が持つ)。
  let contentWidth: number
  if (mode === 'time') {
    contentWidth = timeRowMaxWidth
  } else if (mode === 'score') {
    contentWidth = Math.max(scoreRowWidth, deltaRowWidth)
  } else {
    contentWidth = Math.max(
      scoreRowWidth,
      deltaRowWidth + NIXIE_SMALL_ROW_GAP_PX * s + timeRowMaxWidth
    )
  }
  const width = contentWidth + padX * 2

  const scoreRow = mode === 'time' ? null : { y: padTop, height: scoreH }
  const smallRowY =
    mode === 'time' ? padTop : padTop + scoreH + NIXIE_ROW_GAP_PX * s
  const smallRow = { y: smallRowY, height: smallH }
  const movesRow =
    mode === 'time'
      ? null
      : mode === 'score'
        ? { y: smallRowY, height: smallH }
        : {
            y: padTop + scoreH - NIXIE_MOVES_GLYPH_HEIGHT_PX * s,
            height: NIXIE_MOVES_GLYPH_HEIGHT_PX * s,
          }
  const movesAvailableWidth =
    mode === 'time'
      ? null
      : mode === 'score'
        ? contentWidth
        : contentWidth - scoreRowWidth
  // 補助行 (Issue #42): 連鎖 (左) と残ターゲット (右) の副次読み出しを
  // 小表示行の下に 1 行足す。幅は変えない: 補助行の内容は左右の
  // クラスタ (ラベル + 2 桁) で、scale 1 の full では
  // 左 = 38 + 5 + 約 25.4 = 約 68.4px、右 = 43 + 5 + 約 25.4 =
  // 約 73.4px、合計約 141.9px が内容幅 (約 226px) の内側に収まり、
  // 中央の間隔は約 84px 空く。対戦コンパクト (score、scale 0.62) でも
  // 同じ比率で収まる (内容幅約 109px に対し合計約 88.0px、間隔
  // 約 21.2px)。高さは補助行の分だけ伸びる (scale 1 で 71 → 94px):
  // シングルの帯 (landscape ≈95.8px) には scale 1 のまま収まり
  // (下端と盤面上端の間隔は約 1.8px)、対戦では表示下端 (約 66.3px) と
  // P1/P2 ラベル上端 (約 75.8px) の間隔が約 9.5px 残る。右アンカーの
  // 基準 (Issue #258 / #266) はスコア行・小表示行の幾何だけに依存し、
  // 行の追加では動かない。リザルト情報ブロックは本レイアウトを使わ
  // ないため、その導出 (Issue #271 等) にも影響しない。
  const auxRow =
    mode === 'time'
      ? null
      : {
          y: smallRowY + smallH + NIXIE_AUX_ROW_GAP_PX * s,
          height: NIXIE_AUX_GLYPH_HEIGHT_PX * s,
        }
  const auxChainDigitsX =
    mode === 'time'
      ? null
      : padX + (NIXIE_CHAIN_LABEL_SLOT_WIDTH_PX + NIXIE_AUX_LABEL_GAP_PX) * s
  const rowsBottom =
    auxRow !== null ? auxRow.y + auxRow.height : smallRowY + smallH
  return {
    width,
    height: rowsBottom,
    padX,
    scoreRow,
    smallRow,
    movesRow,
    movesAvailableWidth,
    auxRow,
    auxChainDigitsX,
  }
}

/**
 * 現在のスコア文字列に対する手数行の実効利用可能幅 [px] (純粋関数、
 * Issue #176 レビュー S1)。
 *
 * full ではスコア行は右寄せ (右アンカー) のため、スコアが 7 桁以上へ
 * 伸びると行は左へ伸び、手数行の空きはその分だけ狭くなる
 * (scale 1 では 1 桁あたり約 30px)。{@link NixieUnitLayout.movesAvailableWidth}
 * は 6 桁前提の基準値なので、描画側は本関数で現在のスコア文字列が
 * 実際に占める幅から実効幅を導く。6 桁以下では基準値と一致する。
 * score モードでは手数は小表示行に置かれスコア行とは競合しないため
 * 基準値をそのまま返し、time モードでは null を返す。
 */
export function nixieMovesAvailableWidth(
  layout: NixieUnitLayout,
  mode: NixieDisplayMode,
  scoreString: string
): number | null {
  if (layout.movesAvailableWidth === null) return null
  if (mode !== 'full' || layout.scoreRow === null) {
    return layout.movesAvailableWidth
  }
  const digitCount = Math.max(SCORE_DIGIT_COUNT, scoreString.length)
  const actualScoreRowWidth = nixieRowWidthPx(
    digitCount,
    layout.scoreRow.height
  )
  const contentWidth = layout.width - layout.padX * 2
  return contentWidth - actualScoreRowWidth
}
