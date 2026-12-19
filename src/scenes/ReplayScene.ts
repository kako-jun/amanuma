/**
 * 棋譜リプレイ再生画面 (Issue #168、Issue #199 で全面改修)。
 *
 * `simulateKifu` が再計算したスナップショット列を、ライブのゲームと
 * 同じ構成 (PlayerBoard: ビーカープレート / ビーカー枠 / 水面・泡の
 * 演出 / Next パネル) で 1 手ずつ表示する読み取り専用ビュー。
 * 旧実装は素の BoardRenderer だけを置いていたため、ビーカーも
 * Next 表示も描かれなかった (Issue #199)。
 *
 * 盤面の進行は一切させない: 各 PlayerBoard は初期化直後に
 * `freezeForResult` で凍結し、ステップ切り替えは
 * `PlayerBoard.showReplayState` で表示局面だけを差し替える。
 * 描画はスナップ表示 (コンストラクタの `snapRenderer`) で、バネ補間を
 * 使わないため、ステップを切り替えても盤面の位置・ブロックの描画位置
 * は 1px も動かない (旧実装は setState のたびに全セルの補間状態が
 * 作り直され、盤面全体が跳ねて見えた)。
 *
 * 操作はタッチ (スマートフォン) を標準とする: 右下の縦スタックに
 * 「前へ / 一時停止・再生 / 次へ」のタップ可能な枠なし
 * テキスト行を上からこの順で並べる (Issue #226: タイトルメインメニュー
 * と同じ見た目・配置の流儀。横並び行は持たない)。棋譜が渡された
 * リプレイでは、スタックの最上段に「棋譜」ダウンロード行が加わる
 * (Issue #318: 結果画面で棋譜を選ばずリプレイへ進んでも、再生中の
 * 対局の棋譜をここから落とせるようにする。最下行 = 次への不変条件と
 * 既存 3 行の y は変えず、スタックは上へだけ伸びる)。ダウンロードは
 * 再生状態に触らない (再生中・ポーズ中とも再生を止めない)。
 * ハイライト情報が渡されたリプレイでは、棋譜行の上に「ハイライト」
 * 行が加わる (Issue #346: 一覧パネルから場面を選ぶと GIF クリップを
 * 作成して共有する。書き出しはシェアが基本で、未対応環境では
 * ダウンロードへフォールバックする)。動画レコーダが使える環境
 * では、さらにその上に「動画」行が加わる
 * (Issue #345 で録画行を追加、Issue #352 で自動エンコード化:
 * リプレイを開いた (setReplay) 時点で step 0 の自動再生に追随して
 * エンコードが自動で始まり、行は状態表示と導線を兼ねる —
 * エンコード中は「作成中」、完了後は保持中の動画への導線として
 * 共有できる環境では「シェア」・できない環境では「保存」。
 * エンコード中の手動操作 (一時停止 / 再生・前へ・次へ) と動画行の
 * 再タップはエンコード取消 (破棄) で、「もどる」離脱 / setReplay
 * 差し替え / destroy でも保持分ごと破棄する。エンコードは
 * 最終ステップ表示後 1 インターバル経過 (再生中のときだけ数える)
 * で完了し、完成した Blob はシーンが最大 1 個だけ保持する)。
 * 再生 SE も Issue #345 で入り、前進ステップで
 * その手の再計算結果に応じた効果音を鳴らす (後退・初期表示は無音)。
 * 手動のステップ移動 (「前へ」「次へ」行とキーボード ←/→) は
 * 自動ポーズを伴う (Issue #318 追加指示: 前 / 後を選んだら自動的に
 * ポーズもかかり、その手に留まる。再開は一時停止 / 再生行から)。
 * 「もどる」は
 * 戻りナビゲーション級 (Issue #235) として左上に BackButton
 * 扱い (20px) で置く。行き先は Issue #343 でタイトルではなく
 * この対局の結果画面 (結果オーバーレイ) になり、遷移の実体は
 * main.ts の `onExit` が担う (結果が保持されていない異常系では
 * タイトルへフォールバック)。キーボード
 * (←/→/Esc) も従来通り裏で効くが、キー名の注記は画面に出さない
 * (Issue #199)。
 *
 * 配置はシーン中心原点: 盤面配置は layout.ts の `singleLayout` /
 * `battleLayout` (ビュー左上原点) を中心原点へ変換して使い、
 * ライブのゲーム画面と同じ下端アンカーの構図にする。操作スタックは
 * layout.ts の `replayControlsStack` が決める (右下・右寄せ・縦積み、
 * 最下行 = 次へ)。操作行の文字サイズは Issue #228 でタイトル
 * メイン段と同一 (OPERABLE_FONT_SIZE_PX) に統一した。ただし対戦
 * リプレイの操作行は Issue #252 のスコープ例外として行ごとに
 * 縮小する (P2 盤面の右端へ被らないため: 一時停止 / 再生行 26px、
 * 棋譜行 45px、前へ / 次へ行 41px、動画行 20px (Issue #345 で 35px
 * として追加、Issue #352 で状態ラベル「作成中」/ "ENCODING" の
 * 実測により再導出)。導出は
 * {@link BATTLE_PAUSE_FONT_SIZE_PX} /
 * {@link BATTLE_KIFU_FONT_SIZE_PX} /
 * {@link BATTLE_STEP_FONT_SIZE_PX} /
 * {@link BATTLE_VIDEO_FONT_SIZE_PX} 参照)。シングルのリプレイは
 * 全行 50px のままである。
 *
 * 何手目かの表示 (Issue #228 追加指示): プレーンテキストのステップ
 * 表示は廃止し、ライブプレイで右上に出るのと同じニキシー管表示器
 * (`NixieScoreDisplay`) を同じ位置 (シングルは盤面右上、対戦は
 * `battleNixieLayout` と同じ配置 — 間隔帯の共有時間と P1 スコア、
 * 右帯の P2 スコア、Issue #317) に置き、手数 (MOVES) がリプレイの
 * ステップに追随する。問題の手数上限がある棋譜ではライブと同じ
 * N/M 形式になる。
 */
import {
  Container,
  Graphics,
  Rectangle,
  Text,
  type TextStyle,
  type Ticker,
} from 'pixi.js'
import type { GameState } from '../types/GameState'
import { countSevens } from '../game/board'
import { isTimeAttack } from '../game/mode'
import { hasRemainingTargets } from '../game/scoreDisplay'
import { CELL_SIZE, UI_BG, UI_P1, UI_P2 } from '../constants/colors'
import type { KeyboardCommand, KeyboardManager } from '../input/KeyboardManager'
import { PlayerBoard } from './PlayerBoard'
import {
  SCORE_TOP_PX,
  BATTLE_NIXIE_SCALE,
  BATTLE_NIXIE_TIME_SCALE,
  backNavPosition,
  KIFU_PREV_EXTRA_GAP_PX,
  replayControlsStack,
  rowHitWidthPx,
  scoreDisplayAnchor,
  singleLayout,
  battleLayout,
  battleNixieLayout,
  VIEW_H,
  VIEW_W,
} from './layout'
import {
  clickableHoverTextStyle,
  clickableTextStyle,
  OPERABLE_FONT_SIZE_PX,
} from './clickableStyle'
import { NixieScoreDisplay } from './NixieScoreDisplay'
import { BackButton } from './BackButton'
import { t } from '../lib/i18n'
import { onLanguageChange } from '../lib/language'
import { sevenRunLabel, type ReplayHighlight } from '../kifu/highlights'
import { downloadBlobFile } from '../kifu/download'
import type { ReplayGifRecorderLike } from '../replay/gifClipRecorder'
import { shareFiles } from '../replay/shareFiles'
import { createStoreZip } from '../replay/zipStore'

export type { ReplayHighlight } from '../kifu/highlights'
export type { ReplayGifRecorderLike } from '../replay/gifClipRecorder'
import type { ComputedMoveOutcome } from '../kifu/replay'
import type { SoundManager } from '../audio/SoundManager'
import type { ReplayVideoRecorderLike } from '../replay/videoRecorder'
import type { ReplayVideoShareLike } from '../replay/videoShare'

/** 自動送りの間隔 [ms] (Issue #168)。 */
export const REPLAY_STEP_INTERVAL_MS = 800

/** 操作ボタンのタップ判定の高さ [px] (= 行ピッチ、メイン段の行間と同値)。 */
const CONTROL_HIT_HEIGHT_PX = 60
/** 操作ボタンのフォントサイズ [px] (Issue #228: メイン段と同一)。 */
const CONTROL_FONT_SIZE_PX = OPERABLE_FONT_SIZE_PX

/**
 * 対戦リプレイの一時停止 / 再生行だけのフォントサイズ [px]
 * (Issue #252)。
 *
 * Issue #228 の報告事項だった対戦リプレイでの重なり (50px の
 * 「一時停止」が P2 盤面の右下セルへ被る) は実測で確認されたため、
 * ユーザーの新ルール (「邪魔なくらいはみ出さなかったらそのままでも
 * いいし、その時だけ文字ちっちゃくして重ならんくすればそれでいい」)
 * に基づき、対戦リプレイの一時停止 / 再生行だけをスコープ例外
 * として縮小する (DESIGN.md §3)。シングルのリプレイは 50px の
 * まま変えない (棋譜行・前へ / 次へ行の対戦例外は Issue #317 の
 * 波及修正で別途追加された。各定数のコメント参照)。リプレイ画面は常時 landscape
 * ビュー (800×650) で、portrait 幾何は存在しない
 * (layout.ts の PORTRAIT_SCENES に対戦・リプレイは含まれない)。
 *
 * 導出 (Issue #317 の間隔 124 化に伴い付け直し): P2 盤面の右端
 * (中心原点) は battleLayout (盤面 240×480px) から
 * contentWidthPx = 240×2 + 124 + 12 + 40 = 656、
 * contentLeftPx = (800 − 656) / 2 = 72、p2BoardX = 72 + 240 + 124 =
 * 436 (ビュー座標) → 右端 436 + 240 − 400 = +276 (旧 +262)。
 * スタック右端は replayControlsStack の rightX = 392 で不変。
 * 8px の隙間を空けるにはラベル幅 ≤ 392 − 276 − 8 = 108px が
 * 必要で、最長ラベルは ja「一時停止」(4 字 = 4em) と
 * en「RESUME」(50px 時 206.9px、1em あたり 4.14px) の両方を
 * 見ると en が支配的: 206.9 × (26/50) = 107.6px ≤ 108px
 * (左端 284.4、隙間 8.4px)、27px では 111.7px > 108px で不可の
 * ため 26px とする (ja「一時停止」は 4em = 104px、隙間 12px)。
 * 旧値 29px では en「RESUME」= 120.0px で左端 272 となり盤面へ
 * 4.0px 侵入し、ja「一時停止」= 116px では左端 276.0 で隙間が
 * 0px になるため、29px はもはや成り立たない。
 */
const BATTLE_PAUSE_FONT_SIZE_PX = 26

/** 対戦リプレイの一時停止 / 再生行専用のスタイル対 (Issue #252)。 */
const battlePauseBaseStyle = clickableTextStyle(BATTLE_PAUSE_FONT_SIZE_PX)
const battlePauseHoverStyle = clickableHoverTextStyle(BATTLE_PAUSE_FONT_SIZE_PX)

/**
 * 操作行の実測最大表示幅 [px] (Issue #340)。
 *
 * #337 の原則 (判定幅 = max(下限, 実効表示幅)) の実効表示幅として
 * `rowHitWidthPx` へ渡す値。方式は OptionsScene と同じ実測記録の
 * 定数方式: 当初は実物の `Text.width` を実行時に読んでいたが、
 * jsdom テスト環境では計測のたびに HTMLCanvasElement.getContext の
 * "Not implemented" が console.error へ出る。これは例外ではなく
 * console 出力のため try/catch では捕捉できず、console 汚染ゼロの
 * 契約 (OptionsScene の TC-C-01 と同種) を満たせない。本シーンは
 * ラベル集合が閉じていて全ラベルの実測が揃っているため、実測値を
 * 定数として max() へ渡す方式に切り替えた。
 *
 * 実測 (Issue #340、本番ビルド + ヘッドレス Chrome の Canvas 計測、
 * #318 と同じ手法・同じ書体スタック 700):
 * - 50px: en 'PREV' = 129.1px / 'NEXT' = 129.6px / 'PAUSE' = 160.6px /
 *   'RESUME' = 206.9px / 'KIFU' = 117.4px、ja「棋譜」= 100.0px。
 *   動画行 (Issue #345 で追加実測、Issue #352 で状態ラベルの追加に
 *   伴い再実測): en 'VIDEO' = 152.4px / 'ENCODING' = 263.0px /
 *   'SHARE' = 165.9px / 'SAVE' = 124.0px、ja「動画」= 100.0px /
 *   「作成中」= 150.0px / 「シェア」= 150.0px / 「保存」= 100.0px。
 *   (Issue #352 の再実測は Noto Sans CJK Bold の advance 幅による
 *   計測で、既記録の Canvas 実測値 (VIDEO 152.4 / RESUME 206.9 /
 *   STOP 131.6 等) と ±0.1px 以内で一致することを照合済み。
 *   さらに Issue #352 レビュー N2 で Canvas 実測でも裏付け済み:
 *   ヘッドレス Chrome の Canvas (clickable スタック・700・50px)
 *   で動画行の全状態ラベルを実測し、ja「動画」= 100.0 /
 *   「作成中」= 150.0 / 「保存」= 100.0 / 「シェア」= 150.0、
 *   en 'VIDEO' = 152.4 / 'ENCODING' = 263.0 / 'SAVE' = 124.0 /
 *   'SHARE' = 165.9 と全て記録値に一致し、照合値も 'VIDEO' =
 *   152.4 / 'STOP' = 131.6 を正確に再現、'RESUME' = 206.8
 *   (記録 206.9、±0.1px 以内) だった。)
 * - ja「前へ」「次へ」は未実測だが、同書体・同サイズで実測済みの
 *   ja「棋譜」(全角 2 字) = 100.0px と同じ全角 2 字 = 2em のため
 *   100.0px 級。ja「一時停止」は全角 4 字 = 4em で 50px 時 200px
 *   ({@link BATTLE_PAUSE_FONT_SIZE_PX} の導出に記録あり)、
 *   ja「再生」は全角 2 字 = 100.0px 級。
 * - 対戦側の一時停止 / 再生行の定数 120.0 は、旧 29px 時点の実測値
 *   (en 'PAUSE' = 93.2px / 'RESUME' = 120.0px、ja「一時停止」=
 *   116.0px (4em × 29px)、BATTLE_PAUSE の導出に記録) を安全側の
 *   上限として意図的に保持したもので、現行の対戦例外 26px の
 *   実測値ではない。現行 26px の実最大は 107.6px (en 'RESUME'、
 *   206.9 × 26/50) で、下限 240 未満のため判定は不変である。
 *
 * よって各行の最大は 前へ = 129.1 (en)、次へ = 129.6 (en)、
 * 一時停止 / 再生 = 206.9 (en 'RESUME'、50px) / 120.0 (対戦側、
 * 上記の通り旧 29px 時点の実測値を保持した安全側の上限)、
 * 棋譜 = 117.4 (en)。全て下限 (140 / 240) 未満のため、現行フォント
 * では全行とも判定は下限のまま変わらない (それで正しい)。
 *
 * Issue #346 の行も同じ計測系 (同じ書体スタック 700、50px 時点)
 * で実測し、同じ方式に乗せる:
 * - ハイライト行: 当初 (Issue #346) は ja「ハイライト」= 249.0px /
 *   en 'HIGHLIGHTS' = 307.9px / ja「作成中」= 150.0px /
 *   en 'CREATING' (旧 'RECORDING' = 293.8px より狭い) で、最大は
 *   307.9 (en 'HIGHLIGHTS')、下限 320 未満だった。
 *   Issue #353 で作成中ラベルが何を作っているか分かる文言へ変わり
 *   (ja「作成中」→「ハイライト作成中」、en 'CREATING' →
 *   'CREATING HIGHLIGHTS'、一括時は末尾に「 n/総数」が付く)。
 *   新文言の計測は Canvas 実測ではなく Noto Sans CJK Bold の
 *   フォントメトリクスによる実測で、既存の Canvas 実測記録と
 *   照合して一致を確認した ('HIGHLIGHTS' = 307.9px /
 *   'RESUME' = 206.9px / 'PREV' = 129.1px / 'NEXT' = 129.6px /
 *   'RECORDING' = 293.8px / 'VIDEO' = 152.4px がいずれも既記録と
 *   一致)。50px 時点の新実測: ja「ハイライト作成中」= 399.0px
 *   (全角 8 字) / en 'CREATING HIGHLIGHTS' = 566.2px / 一括形
 *   ja「ハイライト作成中 1/3」= 488.7px /
 *   en 'CREATING HIGHLIGHTS 1/3' = 655.8px。総数が 2 桁になる
 *   場合の最長形 (数字は全桁とも同幅 29.5px のため桁位置に
 *   依らない) は ja「ハイライト作成中 10/10」= 547.7px /
 *   en 'CREATING HIGHLIGHTS 10/10' = 714.8px。
 *   ただしハイライト件数にはコード上の上限がなく、「総数 2 桁が
 *   最大」は前提でしかない。そこで定数は前提を明記した安全側の
 *   値として、総数 3 桁の最長形までカバーする: 数字の桁組
 *   (n 側 + 総数側) が 1 つ増える増分は 2 × 29.5 = 59.0px
 *   のため、en 'CREATING HIGHLIGHTS 100/100' = 714.8 + 59.0
 *   = 773.8px (ja「ハイライト作成中 100/100」= 606.7px)。
 *   前提の根拠: ハイライトは 1 手あたり最大 3 件 (連鎖 /
 *   セブンラン / ピンチ脱出) で、総数 1000 件には 334 手以上の
 *   ハイライト発生手が必要になり、現実の対局手数を大きく
 *   超える。総数 4 桁以上は前提外とする (その場合ラベルは判定幅
 *   を桁組 1 つあたり 59.0px 超える)。
 *   よって定数は 773.8 (en 一括形・前提内最長) となり、下限 320
 *   を超えるためシングル側のハイライト行の判定幅は 773.8 に
 *   なる (動画行と同じく #337 / #340 の原則がそのまま効く)。
 *   対戦側 (17px 例外) の実最大は 773.8 × 17/50 = 263.1px で、
 *   一時停止 / 再生行と同じ方式で対戦専用定数
 *   (HIGHLIGHT_BUTTON_BATTLE_MAX_DISPLAY_WIDTH_PX = 263.1) を
 *   新設し、`setReplay` で引き直す (Issue #353 レビュー S1:
 *   従来は 50px 定数を据え置いていたが、定数が下限を超える行
 *   では対戦側の判定幅まで定数そのものになり、実表示 263.1 と
 *   大きく乖離していた)。263.1 は下限 320 未満のため、対戦側の
 *   判定幅は下限 320 になる。
 * - ハイライト一覧パネルの行: ラベルは種類 + 経過時間で組み立つ
 *   ため、最長ラベル (対戦・ピンチ脱出・en 'P2 PINCH ESCAPE
 *   59:59') の実測 580.0px を最大とする (記録定数として据え置く)。
 *   レビュー N2 でラベルの時刻は M:SS.t 形式 (1/10 秒桁つき)
 *   になった。受入再実測 (Linux ヘッドレスのフォールバック
 *   フォント系は正準系より一律約 4.5% 広い) では、M:SS.t 形の
 *   最長ラベル 'P2 PINCH ESCAPE 59:59.9' が同系で 633.6px
 *   (正準系換算 ≈606px) だった。正準系では旧下限 620 の内側
 *   だが、フォント系によっては 620 を超えうるため、#340 の
 *   原則 (当たり判定は表示幅より狭くしない) を全フォント系で
 *   満たすよう下限を 640 へ引き上げた (見た目は不変、ヒット
 *   幅のみ)。判定は max(640, 580.0) = 640。
 * - パネルのページ送り行: ja「前のページ」「次のページ」=
 *   249.0px / en 'PREV PAGE' = 269.1px / 'NEXT PAGE' = 269.6px。
 *   最大は前ページ 269.1 / 次ページ 269.6 で下限 300 未満。
 * 棋譜 = 117.4 (en)、動画 = 263.0 (en 'ENCODING'、Issue #352)。
 * 動画行は実測最大が下限 140 を超えるため、判定幅は 263.0 に
 * なる (#337 / #340 の原則がそのまま効く)。ハイライト行も
 * Issue #353 以降は定数 773.8 (前提内最大) が下限 320 を超える
 * ため、シングル側の判定幅は 773.8 になる (同原則)。他の行は全て下限
 * (140 / 240) 未満のため、現行フォントでは判定は下限のまま
 * 変わらない (それで正しい)。動画行の対戦側 (20px、Issue #352 の
 * スコープ例外) の実測最大は 105.2 (en 'ENCODING'、263.0 × 20/50)
 * で下限未満のため、対戦時の判定幅は下限 140 のままになる
 * (一時停止 / 再生行と同じく `setReplay` で状態ごとの定数へ
 * 引き直す)。 */

export const PREV_BUTTON_MAX_DISPLAY_WIDTH_PX = 129.1
/** 次へ行の実測最大表示幅 [px] (Issue #340)。 */
export const NEXT_BUTTON_MAX_DISPLAY_WIDTH_PX = 129.6
/** 一時停止 / 再生行 (50px) の実測最大表示幅 [px] (Issue #340)。 */
export const PLAY_PAUSE_BUTTON_MAX_DISPLAY_WIDTH_PX = 206.9
/** 一時停止 / 再生行 (対戦側) の最大表示幅の上限 [px] (Issue #340)。
 * 値は保持する: 旧 29px 時点の実測値 (en 'RESUME' = 120.0) を安全側の
 * 上限として意図的に保持したもので、現行 26px の実最大は 107.6 で、
 * 下限 240 未満のため判定は不変である。 */
export const PLAY_PAUSE_BUTTON_BATTLE_MAX_DISPLAY_WIDTH_PX = 120.0
/** 棋譜行の実測最大表示幅 [px] (Issue #340)。 */
export const KIFU_BUTTON_MAX_DISPLAY_WIDTH_PX = 117.4
/** ハイライト行の実測最大表示幅 [px] (Issue #340 / #346、Issue #353 で再実測)。
 * ハイライト件数にコード上の上限はないため、定数は「総数 3 桁
 * までカバーする」という前提を明記した安全側の値: 前提内最大は
 * en 一括形 'CREATING HIGHLIGHTS 100/100' = 773.8 で、下限 320
 * を超えるためシングル側の判定幅は本値になる。前提の根拠と
 * 導出 (実測 2 桁最長 714.8 + 桁組増分 59.0) は上の計測コメント
 * 参照。 */
export const HIGHLIGHT_BUTTON_MAX_DISPLAY_WIDTH_PX = 773.8
/** ハイライト行 (対戦側・17px 例外) の最大表示幅 [px] (Issue #353)。
 * 773.8 × 17/50 = 263.1。一時停止 / 再生行の対戦専用定数と同じ
 * 方式で `setReplay` が引き直す (Issue #353 レビュー S1)。下限
 * 320 未満のため対戦側の判定幅は下限 320 になる。 */
export const HIGHLIGHT_BUTTON_BATTLE_MAX_DISPLAY_WIDTH_PX = 263.1
/** ハイライト一覧パネルの行の実測最大表示幅 [px] (Issue #340 / #346)。 */
export const HIGHLIGHT_PANEL_ROW_MAX_DISPLAY_WIDTH_PX = 580.0
/** ハイライト一覧パネルの前ページ行の実測最大表示幅 [px] (Issue #340 / #346)。 */
export const HIGHLIGHT_PANEL_PREV_BUTTON_MAX_DISPLAY_WIDTH_PX = 269.1
/** ハイライト一覧パネルの次ページ行の実測最大表示幅 [px] (Issue #340 / #346)。 */
export const HIGHLIGHT_PANEL_NEXT_BUTTON_MAX_DISPLAY_WIDTH_PX = 269.6
/**
 * 動画行の実測最大表示幅 [px] (Issue #345、定数方式は Issue #340、
 * Issue #352 で状態ラベルの追加に伴い再実測)。
 * 全言語・全状態 (動画 / 作成中 / 保存 / シェア) の最大は
 * en 'ENCODING' = 263.0 で、下限 140 を超える唯一の行のため、
 * 判定幅は本値になる。
 */
export const VIDEO_BUTTON_MAX_DISPLAY_WIDTH_PX = 263.0
/**
 * 動画行 (対戦側) の実測最大表示幅 [px] (Issue #352)。
 * 対戦例外 20px での全状態最大は en 'ENCODING' = 263.0 × 20/50
 * = 105.2 で、下限 140 未満のため対戦時の判定幅は下限のままに
 * なる。一時停止 / 再生行と同じく、`setReplay` がスタイル対の
 * 差し替えに合わせて状態ごとの定数で判定幅を引き直す。
 */
export const VIDEO_BUTTON_BATTLE_MAX_DISPLAY_WIDTH_PX = 105.2

/**
 * 対戦リプレイの棋譜行だけのフォントサイズ [px] (Issue #252 の
 * スコープ例外、Issue #317 の波及修正で追加)。
 *
 * Issue #318 の追加時点では間隔 96 の旧幾何 (P2 盤面右端 +262、
 * ラベル幅予算 122px) で en「KIFU」が収まっていたため棋譜行は
 * 例外不要とされたが、Issue #317 の間隔 124 化で右端が +276 へ
 * 動き、予算は一時停止行と同じ 392 − 276 − 8 = 108px になった。
 * 実測 (本番ビルド + ヘッドレス Chrome の Canvas 計測、書体は
 * clickableStyle のスタック・700、50px 時点): ja「棋譜」=
 * 100.0px (予算内)、en「KIFU」= 117.4px (予算超過、左端
 * 392 − 117.4 = 274.6 で盤面右端 +276 を 1.4px 跨ぐ。棋譜行の
 * 中心 y = +87 は盤面の y 範囲 −221.2..+258.8 の内側のため
 * 実重なり)。en が支配的で、45px では 117.4 × (45/50) =
 * 105.7px ≤ 108px (左端 286.3、隙間 10.3px)、46px では
 * 108.0px > 108px で不可のため 45px とする (ja「棋譜」は
 * 45px で 90.0px)。シングルリプレイの棋譜行は
 * 50px のまま変えない。
 */
const BATTLE_KIFU_FONT_SIZE_PX = 45

/** 対戦リプレイの棋譜行専用のスタイル対 (Issue #252 / #317)。 */
const battleKifuBaseStyle = clickableTextStyle(BATTLE_KIFU_FONT_SIZE_PX)
const battleKifuHoverStyle = clickableHoverTextStyle(BATTLE_KIFU_FONT_SIZE_PX)

/**
 * 対戦リプレイの前へ / 次へ行だけのフォントサイズ [px]
 * (Issue #252 のスコープ例外、Issue #317 の波及修正で追加)。
 *
 * 一時停止行と同じ 108px 予算 (392 − 276 − 8) に対する実測
 * (棋譜行と同じ計測系、50px 時点): ja「前へ」「次へ」はともに
 * 100.0px で予算内だが、en「PREV」= 129.1px / en「NEXT」=
 * 129.6px はどちらも予算超過である。両行とも en が支配的で、
 * 最大の整数 px は偶然にも同じ 41px になるため 1 定数を共有
 * する: 41px では PREV = 129.1 × (41/50) = 105.9px (隙間
 * 10.1px)、NEXT = 129.6 × (41/50) = 106.3px (隙間 9.7px)
 * でともに ≤ 108px、42px では PREV = 108.4px / NEXT =
 * 108.9px でどちらも不可 (ja は 41px で 2em = 82.0px)。
 * シングルリプレイの前へ / 次へ行は 50px のまま変えない。
 */
const BATTLE_STEP_FONT_SIZE_PX = 41

/** 対戦リプレイの前へ / 次へ行専用のスタイル対 (Issue #252 / #317)。 */
const battleStepBaseStyle = clickableTextStyle(BATTLE_STEP_FONT_SIZE_PX)
const battleStepHoverStyle = clickableHoverTextStyle(BATTLE_STEP_FONT_SIZE_PX)

/**
 * 対戦リプレイのハイライト行だけのフォントサイズ [px]
 * (Issue #252 のスコープ例外、Issue #346 で追加)。
 *
 * 同じ 108px 予算 (スタック右端 392 − P2 盤面右端 276 − 隙間 8) に
 * 対する実測 (既存行と同じ計測系: Noto Sans CJK Bold、50px 時点):
 * ja「ハイライト」= 249.0px は予算内だが、en「HIGHLIGHTS」=
 * 307.9px が支配的で予算超過である。307.9 × (17/50) = 104.7px
 * ≤ 108px (隙間 11.3px)、18px では 110.8px > 108px で不可のため
 * 17px とする (ja は 17px で 84.7px)。シングルリプレイの
 * ハイライト行は 50px のまま変えない。導出の詳細は DESIGN.md
 * §3 例外表 (iii) 参照。
 *
 * なお Issue #353 の作成中ラベル (「ハイライト作成中」 /
 * 'CREATING HIGHLIGHTS'、一括時は進捗付き) は 17px 換算で最大
 * 263.1px となり 108px 予算を超え、作成中の一時だけ P2 盤面へ
 * 重なる。これは kako 判断 (2026-12-19) による予算の例外として
 * DESIGN.md §3 例外表 (iii) に明記した (通常時ラベルは従来通り
 * 予算内に収まる)。
 */
const BATTLE_HIGHLIGHT_FONT_SIZE_PX = 17

/** 対戦リプレイのハイライト行専用のスタイル対 (Issue #346)。 */
const battleHighlightBaseStyle = clickableTextStyle(
  BATTLE_HIGHLIGHT_FONT_SIZE_PX
)
const battleHighlightHoverStyle = clickableHoverTextStyle(
  BATTLE_HIGHLIGHT_FONT_SIZE_PX
)

/**
 * クリップの前幅 [ステップ] (Issue #346)。
 * ハイライトの場面の {@link CLIP_BEFORE_STEPS} 手前から録画する。
 * 単位は自動送りのステップ間隔 (`REPLAY_STEP_INTERVAL_MS` = 800ms)
 * で、前幅 3 手 = 2.4 秒: 場面の直前の盤面変化 (落下・着地) を
 * 含める最小限の助走として 3 手とする。
 */
export const CLIP_BEFORE_STEPS = 3

/**
 * クリップの後幅 [ステップ] (Issue #346)。
 * ハイライトの場面から {@link CLIP_AFTER_STEPS} 手後まで録画する。
 * 前幅 3 + 後幅 5 = 8 ステップ × 800ms ≒ 6.4 秒が本編で、場面の
 * 結果 (連鎖の帰結・スコア) まで見せるために後幅を前幅より長く取る。
 * 末尾では終了ステップを 1 間隔ぶん (800ms) 保持してから止める
 * 余韻を付ける (総尺 ≒ 7.2 秒)。
 */
export const CLIP_AFTER_STEPS = 5

/**
 * ハイライト一覧パネルの「全部シェア」行の最大表示幅 [px]
 * (Issue #346 計画追加)。当初は実測未実施の暫定見積もりだった:
 * 受入再実測 (パネル行と同じフォールバックフォント系) では
 * en 'SHARE ALL' = 286.1px / ja「全部シェア」= 250.0px で、
 * 暫定見積もり 300.0 が実測最大 (286.1) を覆う安全側の値だった
 * ため、記録定数は 300.0 のまま据え置く。下限 640 未満のため
 * 判定幅は下限のまま変わらない。
 */
export const HIGHLIGHT_PANEL_SHARE_ALL_MAX_DISPLAY_WIDTH_PX = 300.0

/** ハイライト一覧パネルの 1 ページあたりの最大行数 (Issue #346)。 */
export const HIGHLIGHT_PANEL_PAGE_SIZE = 5

/**
 * 経過時間を M:SS.t 表記にする (1/10 秒を常時 1 桁、Issue #346、
 * レビュー N2 で M:SS から変更)。
 *
 * 1 秒粒度では同種・隣接ステップ (例: step5 の 0:04 と step6 の
 * 0:04) のラベルが完全同文になり区別できない。ハイライト時刻は
 * 800ms 刻みのため 1/10 秒桁まで見れば必ず一意になる
 * ({@link clipFilename} の時刻形式と揃える)。
 */
export function formatHighlightTime(elapsedMs: number): string {
  const totalTenths =
    Number.isFinite(elapsedMs) && elapsedMs > 0
      ? Math.floor(elapsedMs / 100)
      : 0
  const minutes = Math.floor(totalTenths / 600)
  const seconds = String(Math.floor(totalTenths / 10) % 60).padStart(2, '0')
  const tenths = totalTenths % 10
  return `${minutes}:${seconds}.${tenths}`
}

/**
 * ハイライト行の表示ラベル (Issue #346): 種類 + 場面の経過時間。
 * 対戦では先頭に P1 / P2 を付けてどちらの盤面の場面かを示す。
 * 連鎖は i18n のパラメータ付き文字列、セブンランは `777` 等の
 * 数字列、ピンチ脱出は i18n キーで表す。
 */
export function highlightRowLabel(
  highlight: ReplayHighlight,
  battle: boolean
): string {
  const kindLabel =
    highlight.kind === 'chain'
      ? t('replayHighlightChain', { level: highlight.chainLevel ?? 0 })
      : highlight.kind === 'sevenRun'
        ? sevenRunLabel(highlight.sevenRunLength ?? 3)
        : t('replayHighlightPinch')
  const prefix = battle ? `P${highlight.player + 1} ` : ''
  return `${prefix}${kindLabel} ${formatHighlightTime(highlight.elapsedMs)}`
}

/**
 * クリップのファイル名 (Issue #346):
 * `amanuma-clip-<種類>-<時刻>.<ext>`。時刻は経過時間を
 * `<分>m<秒2桁>s<1/10秒1桁>` としたファイル名に使える形で、棋譜
 * ファイル名 (`amanuma-kifu-…`) と同じ接頭辞の流儀に合わせる。
 *
 * 1/10 秒の桁は常時付ける: ハイライト時刻は 800ms 刻み
 * (stepIndex × 800) のため、1 秒粒度では 5 の倍数の step と
 * その次の step (例: 4000ms と 4800ms がどちらも `0m04s`) で
 * 同種ハイライトのファイル名が完全一致し、一括 ZIP に同名
 * エントリが 2 件入る (share の File 配列も同名重複になる)。
 * 800ms 刻みの時刻は 1/10 秒桁まで見れば必ず一意になる。
 * パネル行ラベルの時刻表示も同じ理由で M:SS.t 形式に揃える
 * ({@link formatHighlightTime}、レビュー N2)。
 */
export function clipFilename(
  highlight: ReplayHighlight,
  extension: string
): string {
  const totalTenths = Math.max(0, Math.floor((highlight.elapsedMs || 0) / 100))
  const minutes = Math.floor(totalTenths / 600)
  const seconds = String(Math.floor(totalTenths / 10) % 60).padStart(2, '0')
  const tenths = totalTenths % 10
  return `amanuma-clip-${highlight.kind}-${minutes}m${seconds}s${tenths}.${extension}`
}

/**
 * 対戦リプレイの動画行だけのフォントサイズ [px] (Issue #252 の
 * スコープ例外、Issue #345 で追加、Issue #352 で再導出)。
 *
 * 一時停止行と同じ 108px 予算 (スタック右端 392 − P2 盤面右端
 * 276 − 隙間 8) に対する実測 (50px 時点): Issue #345 時点では
 * ja「動画」= 100.0px / en「VIDEO」= 152.4px が支配的で 35px
 * だったが、Issue #352 で状態ラベル (作成中 / 保存 / シェア) が
 * 増え、en「ENCODING」= 263.0px が新たな支配値になった
 * (ja「作成中」「シェア」= 150.0px、en「SHARE」= 165.9px、
 * en「SAVE」= 124.0px、ja「保存」= 100.0px)。20px では
 * 263.0 × (20/50) = 105.2px ≤ 108px (左端 286.8、隙間 10.8px)、
 * 21px では 110.5px > 108px で不可のため 20px とする
 * (en「SHARE」は 20px で 66.4px、ja は最長でも 60.0px)。
 * シングルリプレイの動画行は 50px のまま変えない。
 */
const BATTLE_VIDEO_FONT_SIZE_PX = 20

/** 対戦リプレイの動画行専用のスタイル対 (Issue #252 / #345)。 */
const battleVideoBaseStyle = clickableTextStyle(BATTLE_VIDEO_FONT_SIZE_PX)
const battleVideoHoverStyle = clickableHoverTextStyle(BATTLE_VIDEO_FONT_SIZE_PX)
export interface ReplaySceneOptions {
  /** 終了 (「もどる」ボタン / Esc) の通知先。 */
  onExit: () => void
  /**
   * 棋譜ダウンロード (Issue #318、任意)。棋譜ダウンロードは
   * Issue #343 で本画面に一本化された (結果画面に棋譜行は無い)。
   * 渡されたリプレイでは右下スタック最上段に「棋譜」行が出る。実際の
   * ハンドラは対局ごとに変わるため、通常は `setReplay` の第 3 引数で
   * 対局のレコードに紐づくものを渡す (main.ts の showReplay)。
   *
   * 意味論に注意: コンストラクタで渡したハンドラが有効なのは
   * 最初の `setReplay` 呼び出しまでである。正は `setReplay` の
   * 第 3 引数で、`setReplay` を第 3 引数なしで呼ぶとコンストラクタ分も
   * 含めてハンドラは解除され、棋譜行は消える (N318-RP-03 が固定)。
   * つまりコンストラクタ渡しは「最初のリプレイ専用」の初期値であり、
   * 対局ごとのハンドラをここで恒常的に差し替える口ではない。
   */
  onKifuYaml?: () => void
  /**
   * ハイライトクリップの GIF レコーダ (Issue #346、任意)。
   * `src/replay/gifClipRecorder.ts` の `GifClipRecorder` を main.ts
   * が Pixi の extract キャプチャで組み立てて渡す。無い環境では
   * クリップ書き出しは行わず、ハイライトの選択はその場面への
   * シークだけを行う。
   */
  clipRecorder?: ReplayGifRecorderLike | null
  /**
   * リプレイ再生 SE 用の SoundManager (Issue #345、任意)。
   * 渡された場合だけ、前進ステップでその手の再計算結果
   * (`setReplay` 第 4 引数) に応じた効果音を鳴らす。無ければ無音
   * (従来通り)。
   */
  soundManager?: SoundManager | null
  /**
   * リプレイ動画レコーダ (Issue #345、任意)。渡され、かつ
   * `isSupported()` が true の場合だけ、スタック最上段に「動画」行
   * が出る。実体は main.ts が canvas / SE タップを配線した
   * `ReplayVideoRecorder` で、テストでは
   * `ReplayVideoRecorderLike` のフェイクを注入できる。
   * Issue #352: エンコードは `setReplay` で自動開始し、完了した
   * Blob はレコーダの完了 callback から `acceptEncodedVideo` で
   * 受け取ってシーンが保持する。
   */
  videoRecorder?: ReplayVideoRecorderLike | null
  /**
   * 完成動画のファイル共有 (Issue #352、任意)。渡され、かつ保持中
   * の動画を共有できる環境では、ready 状態の動画行が「シェア」に
   * なり、タップで共有シートを開く。実体は main.ts が配線する
   * `NavigatorVideoShare` で、テストではフェイクを注入できる。
   * 未注入なら共有不可として扱う (ラベルは「保存」になる)。
   */
  videoShare?: ReplayVideoShareLike | null
  /**
   * 完成動画のダウンロード (Issue #352、任意)。共有できない環境で
   * ready 状態の動画行 (ラベル「保存」) がタップされたときに、
   * 保持中の Blob とファイル名で呼ばれる。実ダウンロードは
   * main.ts が `downloadBlobFile` で行う。
   */
  onDownloadVideo?: (blob: Blob, filename: string) => void
}

/** `setReplay` の第 5 引数 (Issue #346)。 */
export interface ReplayExtras {
  /** ハイライト一覧。渡されたリプレイでのみハイライト行を出す。 */
  highlights?: readonly ReplayHighlight[]
}

/**
 * 操作ボタンのスタイルは共有のクリック可能テキストスタイル
 * (Issue #198、clickableStyle.ts) を使う。サイズは Issue #228 で
 * タイトルメイン段と同一 (OPERABLE_FONT_SIZE_PX) に統一し、
 * 書体・ウェイト・色・グローもタイトルメニュー画像の印象に揃える
 * (DESIGN.md §3: ローカルにスタイルを書かない)。「一時停止 / 再生」
 * は状態で文言が切り替わる動的行のため画像ではなくテキストのまま。
 */
const buttonBaseStyle = clickableTextStyle(CONTROL_FONT_SIZE_PX)
const buttonHoverStyle = clickableHoverTextStyle(CONTROL_FONT_SIZE_PX)

/**
 * 操作行 1 つ分の部品一式。export はテスト・観測用の公開である
 * (既存の「テスト・観測用 getter」— `kifuDownloadButton` 等 — と
 * 同じ流儀で、テストが操作行のスタイル対・hover 状態・スロット幅を
 * 観測するために型を外へ出す)。本番コードは `makeButton` の戻り値と
 * して内部で保持するだけで、この型名を直接参照しない。
 */
export interface ControlButton {
  container: Container
  text: Text
  /**
   * スタックのタップ判定幅の下限 [px] (右端から左へ張る)。
   * 実際の判定幅は Issue #340 で
   * `rowHitWidthPx(本値, 実測最大表示幅の定数)` により
   * max(下限, 実効表示幅) で決まる (定数の導出は
   * PREV_BUTTON_MAX_DISPLAY_WIDTH_PX 等のコメント参照)。
   */
  slotWidthPx: number
  /** 通常時のスタイル (Issue #252: 対戦リプレイでは行ごとに差し替わる)。 */
  baseStyle: TextStyle
  /** hover 時のスタイル (baseStyle と対で差し替わる)。 */
  hoverStyle: TextStyle
  /**
   * ポインタが乗っているか (Issue #252 レビュー N1)。
   * setReplay がスタイル対を差し替えるとき、hover 中なら hover 側を
   * 選び直すために保持する (TitleScene / OptionsScene の
   * hover 中差し替えと同じ流儀)。
   */
  hovered: boolean
}

export class ReplayScene extends Container {
  private readonly opts: ReplaySceneOptions
  private boards: PlayerBoard[] = []
  /** steps[0] = 初期局面、steps[i] = i 手目の直後。 */
  private steps: GameState[][] = []
  private stepIndex = 0
  private elapsedSinceStepMs = 0
  /** 自動送りの一時停止 (Issue #199)。入場時は false = 自動再生。 */
  private paused = false
  /** ニキシー表示器 (Issue #228 追加指示、`setReplay` で盤面数に応じて作る)。 */
  private singleDisplay: NixieScoreDisplay | null = null
  private p1Display: NixieScoreDisplay | null = null
  private p2Display: NixieScoreDisplay | null = null
  private timeDisplay: NixieScoreDisplay | null = null
  private readonly boardLayer = new Container()
  private readonly prevButton: ControlButton
  private readonly playPauseButton: ControlButton
  private readonly nextButton: ControlButton
  /**
   * 棋譜ダウンロード行 (Issue #318)。棋譜ハンドラがセットされて
   * いるときだけ表示し、スタックの最上段に入る。
   */
  private readonly kifuButton: ControlButton
  /**
   * 動画録画行 (Issue #345)。レコーダが注入され対応可能なときだけ
   * 表示し、スタックの最上段 (棋譜行の上) に入る。
   */
  private readonly videoButton: ControlButton
  /** レコーダが注入され、この環境で録画できるか (構築時に確定)。 */
  private readonly videoSupported: boolean
  /**
   * 着手ごとの再計算結果 (Issue #345、`setReplay` 第 4 引数)。
   * 前進ステップの再生 SE の発音マッピングに使う。着手順で全
   * プレイヤー共通の列 (対戦でもその手の outcome をそのまま使う)。
   */
  private outcomes: readonly ComputedMoveOutcome[] = []
  /**
   * 最終ステップ表示後の経過 [ms] (Issue #345)。録画中・再生中・
   * 末尾到達のときだけ積算し、1 インターバル経過でエンコードを
   * 自動完了する判定に使う。
   */
  private recordingTailMs = 0
  /**
   * 完成した動画の保持 (Issue #352)。エンコード完了時に
   * `acceptEncodedVideo` で受け取り、最大 1 個だけ保持する
   * (ready 状態の根拠)。setReplay 差し替え・離脱・destroy で
   * 破棄する。サイズは #345 実測で ≈1.09 MB/分 のため、保持が
   * 常に 1 個なら追加の上限は設けない。
   */
  private encodedVideo: { blob: Blob; filename: string } | null = null
  /** 共有シート表示中の再入防止 (Issue #352)。 */
  private videoShareInFlight = false
  /**
   * 完了停止 / 破棄停止を要求済みか (Issue #352)。停止は非同期に
   * 完了するため、完了までは `isRecording()` が true のままになり、
   * `update` の tail 判定が停止を再要求し続ける。要求済みフラグで
   * 間引き、録画終了通知と開始時に戻す (実レコーダ側の二重委譲
   * ガードと二重化するが、シーンの状態としても「停止要求中」を
   * 1 回だけにする)。
   */
  private videoStopRequested = false
  /**
   * 完了を受け入れる録画セッションの世代番号 (Issue #352 世代
   * ガード)。エンコード開始の成功時にレコーダの `sessionId()` で
   * 確定し、取消・破棄で無効化 (null) する。`acceptEncodedVideo`
   * は同伴された世代番号がこれと一致する完了だけを保持する:
   * setReplay 差し替え・離脱・破棄を跨いだ旧セッション由来の
   * 遅延完了は、現在表示中のリプレイの動画ではないため、保持
   * せず・ready 化せず・ラベルにも影響させない (黙って捨てる)。
   * 受け入れは 1 セッションにつき 1 回だけで、受け入れた時点で
   * 無効化する。
   */
  private expectedVideoSession: number | null = null
  /**
   * 自動開始の保留 (Issue #352 レビュー M1)。`setReplay` 末尾の
   * 自動開始が、前リプレイの破棄停止が実レコーダで非同期に進行中
   * (onstop 未着で `recorder` が残っている) のために失敗した場合
   * だけ true になる。レコーダの終了通知を受けた時点で保留が
   * あれば `startVideoEncoding()` を 1 回だけ再試行し、成功すれば
   * 保留は解ける。再試行も停止処理中で失敗した場合は保留を維持し、
   * 次の終了通知で再び試す。開始失敗の理由が停止処理中でなければ
   * 保留は立てない (従来どおり idle のまま、動画行タップが再試行口)。
   *
   * 保留の消し方: 新しい `setReplay` (冒頭の `discardVideo`)・
   * 離脱・destroy はいずれも `discardVideo` / `cancelVideoEncoding`
   * 経由で保留を落とすため、古い保留が次のリプレイへ残ることは
   * ない (差し替え時は末尾の自動開始が自分の保留を立て直す)。
   * 手動操作の扱い (判断の記録): 保留中は旧レコーダがまだ録画中
   * (`isRecording()` が true) で行ラベルも「作成中」のため、動画行
   * タップ・一時停止 / 再生・前へ・次へはいずれも既存の
   * 「エンコード中の手動操作 = 取消」として効き、保留も一緒に
   * 落ちる (自動開始をユーザーが取り消した、という自然な帰結。
   * 保留を「未開始の idle」とみなしてタップを手動開始に読み替える
   * ことはしない — 表示状態 (作成中) と操作の意味を一致させる)。
   */
  private videoAutoStartPending = false
  /** 現在のリプレイの棋譜ダウンロードハンドラ (未セットなら null)。 */
  private kifuYamlHandler: (() => void) | null = null
  /** ハイライト行 (Issue #346)。ハイライトが渡されたときだけ表示。 */
  private readonly highlightButton: ControlButton
  /** 現在のリプレイのハイライト (未セットなら null)。 */
  private highlights: readonly ReplayHighlight[] | null = null
  /** ハイライト一覧パネル (Issue #346)。 */
  private readonly highlightPanel = new Container()
  private highlightPanelOpen = false
  private highlightPanelPage = 0
  private readonly panelRowButtons: ControlButton[] = []
  private panelRowHighlights: (ReplayHighlight | null)[] = []
  private readonly panelNoneText: Text
  private readonly panelPrevButton: ControlButton
  private readonly panelNextButton: ControlButton
  /** ハイライト一覧パネルの「全部シェア」行 (Issue #346 計画追加)。 */
  private readonly panelShareAllButton: ControlButton
  private readonly panelCloseButton: BackButton
  /** 録画中のクリップ (Issue #346)。 */
  private recordingClip: {
    highlight: ReplayHighlight
    endStep: number
    tailMs: number
  } | null = null
  /**
   * 一括作成 (全部シェア) の進行状態 (Issue #346 計画追加)。
   * 現在作成中の 1 件は `recordingClip` 側が持ち、こちらは残り
   * キューと作成済みファイル、進捗 (done / total) を持つ。
   * 単発のクリップ作成では null。
   */
  private clipBatch: {
    queue: ReplayHighlight[]
    files: { highlight: ReplayHighlight; blob: Blob }[]
    total: number
    done: number
  } | null = null
  /**
   * 録画セッションの世代 (Issue #346)。
   * `setReplay` と新しい録画の開始のたびに進める。録画終了処理が
   * `recorder.stop()` を待っている間に世代が進んでいたら、その
   * 終了処理は破棄済みセッションのものなので、新しいリプレイ
   * (または新しい録画) の状態には一切触れない。
   */
  private recordingGeneration = 0
  /** 左上の「もどる」(Issue #235、BackButton 扱い)。 */ private readonly exitButton: BackButton
  private readonly unsubLanguage: () => void
  /**
   * レコーダの録画終了通知の購読解除関数 (Issue #345)。停止は
   * 非同期に完了するため、`stop()` 直後のラベル引き直しでは足りず、
   * 実際に終わった通知で状態に合わせたラベルへ引き直す。
   * レコーダ未注入なら null。
   */
  private readonly unsubVideoEnded: (() => void) | null
  /**
   * レコーダの録画中エラー通知の購読解除関数 (Issue #352 レビュー
   * S1)。エラー時は受け入れ世代を無効化して idle へ戻す。正常停止
   * では終了通知が完了受け渡しより先に来るため、世代の無効化は
   * 終了通知ではなくこのエラー通知でのみ行う (終了通知で一律に
   * 消すと正常完了まで捨ててしまう)。レコーダ未注入なら null。
   */
  private readonly unsubVideoError: (() => void) | null

  constructor(opts: ReplaySceneOptions) {
    super()
    this.opts = opts

    this.addChild(this.boardLayer)

    // 操作行 (Issue #199): 前へ / 一時停止・再生 / 次へ。
    // 全て pointertap だけで操作でき、キーボードは不要。
    const back = this.makeButton(
      t('replayPrev'),
      140,
      PREV_BUTTON_MAX_DISPLAY_WIDTH_PX,
      () => this.stepBack()
    )
    this.prevButton = back
    const playPause = this.makeButton(
      t('replayPause'),
      240,
      PLAY_PAUSE_BUTTON_MAX_DISPLAY_WIDTH_PX,
      () => this.togglePlayPause()
    )
    this.playPauseButton = playPause
    const forward = this.makeButton(
      t('replayNext'),
      140,
      NEXT_BUTTON_MAX_DISPLAY_WIDTH_PX,
      () => this.stepForward()
    )
    this.nextButton = forward
    // ハイライト行 (Issue #346): 棋譜行と同じ作法でスタックの
    // 最上段に入る。ハイライト情報が渡されたリプレイでのみ表示する。
    const highlightsBtn = this.makeButton(
      t('replayHighlights'),
      320,
      HIGHLIGHT_BUTTON_MAX_DISPLAY_WIDTH_PX,
      () => this.openHighlightPanel()
    )
    this.highlightButton = highlightsBtn
    highlightsBtn.container.visible = false
    this.addChild(highlightsBtn.container)
    // 棋譜ダウンロード行 (Issue #318): ラベルは i18n キー
    // (kifuRow、「棋譜」/ KIFU) を使い、サイズは    // 原則として他の操作行と同じ OPERABLE_FONT_SIZE_PX (50px)。
    // ただし対戦リプレイだけは Issue #317 の波及修正でスコープ
    // 例外 45px になる (setReplay がスタイル対を差し替える、導出は
    // BATTLE_KIFU_FONT_SIZE_PX 参照)。タップしても再生状態には
    // 触らない (ダウンロードは再生を止めない)。ハンドラが無い
    // リプレイでは行自体を出さない。
    //
    // 実測と新幾何 (Issue #318 の計測系を Issue #317 の波及修正で
    // 全行へ拡張: 本番ビルド + ヘッドレス Chrome の Canvas 計測、
    // 書体は clickableStyle のスタック・700、50px 時点):
    // ja「棋譜」= 100.0px、en「KIFU」= 117.4px (同じ計測で
    // en「RESUME」= 206.8px となり Issue #252 の 206.9px と
    // 一致するため計測系は信頼できる)。Issue #318 の追加時点は
    // 間隔 96 の旧幾何で P2 盤面の右端が中心 +262、予算は
    // ラベル幅 ≤ 122px で en も収まっていたが、Issue #317 の
    // 間隔 124 化で右端は +276 へ動き、予算は 392 − 276 − 8 =
    // 108px になった。en「KIFU」の左端は 392 − 117.4 = 274.6
    // で盤面右端を 1.4px 跨ぎ、棋譜行の中心 y = +87 は盤面の
    // y 範囲 (−221.2..+258.8) の内側のため実重なりになる。
    // よって対戦リプレイの棋譜行は 45px のスコープ例外とする
    // (45px で 105.7px、隙間 10.3px。DESIGN.md §3 例外表 (iii)
    // へ統合)。シングルでは盤面右端 (中心 +120) と Next パネル
    // 右端にも届かないため 50px のままである。前へ / 次へ行も同じ計測で en が予算
    // 超過だったため対戦だけ 41px になる (BATTLE_STEP_FONT_SIZE_PX
    // 参照)。
    //
    // 補足 (レビュー question への回答): 上の「被らない」は
    // 可視ラベル (文字のインク幅) の話である。タップ判定の
    // hitArea はスロット幅 140px ぶん左へ張るため、左端は
    // 392 − 140 = 252 となり、対戦時は P2 盤面の右端 (+276) へ
    // 24px 食い込む。ただしこれは棋譜行固有ではなく、前へ / 次へ
    // 行 (同じ 140px スロット) からの既定パターンであり、リプレイの
    // 盤面は凍結されていて入力を受け付けないため、食い込んだ領域の
    // タップが盤面側へ誤って届く実害は無い。
    const kifu = this.makeButton(
      t('kifuRow'),
      140,
      KIFU_BUTTON_MAX_DISPLAY_WIDTH_PX,
      () => {
        if (this.highlightPanelOpen || this.recordingClip !== null) return
        this.kifuYamlHandler?.()
      }
    )
    this.kifuButton = kifu
    this.kifuYamlHandler = opts.onKifuYaml ?? null
    kifu.container.visible = this.kifuYamlHandler !== null
    this.addChild(kifu.container)
    // 動画行 (Issue #345、Issue #352 で自動エンコード化): レコーダ
    // が注入され、この環境で録画できるときだけ出す。エンコードは
    // setReplay で自動開始し、行は状態表示と導線を兼ねる
    // (待機「動画」/ エンコード中「作成中」/ ready「シェア」または
    // 「保存」)。タップの意味は状態で変わる (handleVideoRowTap)。
    // スタックでは棋譜行より上の最上段に入る。
    const video = this.makeButton(
      t('replayVideo'),
      140,
      VIDEO_BUTTON_MAX_DISPLAY_WIDTH_PX,
      () => this.handleVideoRowTap()
    )
    this.videoButton = video
    let videoSupported = false
    try {
      videoSupported = opts.videoRecorder?.isSupported() ?? false
    } catch {
      videoSupported = false
    }
    this.videoSupported = videoSupported
    video.container.visible = videoSupported
    this.addChild(video.container)
    // 録画終了の通知を購読する (Issue #345): MediaRecorder の停止は
    // 非同期 (onstop まで isRecording() が true のまま) で、エラー
    // 復帰もシーン側からは見えないため、stop() 直後の
    // refreshVideoLabel だけではラベルが「作成中」に残る。実際に
    // 終わった通知で引き直す。購読自体が throw する壊れた注入でも
    // 構築は止めない (isSupported の防御と同じ流儀)。
    let unsubVideoEnded: (() => void) | null = null
    try {
      unsubVideoEnded =
        opts.videoRecorder?.onRecordingEnded(() => {
          this.videoStopRequested = false
          // Issue #352 レビュー M1: 自動開始が前リプレイの停止
          // 処理中につき保留されていたら、レコーダが idle に戻った
          // この時点で 1 回だけ再試行する。
          this.retryPendingVideoAutoStart()
          this.refreshVideoLabel()
        }) ?? null
    } catch {
      unsubVideoEnded = null
    }
    this.unsubVideoEnded = unsubVideoEnded
    // 録画中エラーの通知を購読する (Issue #352 レビュー S1):
    // エラー時は終了通知でラベルが idle へ戻るだけでは足りず、
    // 受け入れ世代 (`expectedVideoSession`) が残ると、エラー後に
    // そのセッションの完了が遅れて届いた場合に ready 化しうる
    // (従来はレコーダ側がエラー時に onstop ハンドラを外す実装
    // 都合に依存していた)。エラー通知で世代を無効化し、シーン
    // 自身の契約として「エラー後の完了は受け入れない」を持つ。
    // 発火順序はレコーダ側が保証する (エラー通知 → 終了通知):
    // 終了通知側の保留再試行が立てる新しい世代は巻き添えに
    // ならない。購読が throw する壊れた注入でも構築は止めない。
    let unsubVideoError: (() => void) | null = null
    try {
      unsubVideoError =
        opts.videoRecorder?.onRecordingError(() => {
          this.expectedVideoSession = null
          this.refreshVideoLabel()
        }) ?? null
    } catch {
      unsubVideoError = null
    }
    this.unsubVideoError = unsubVideoError
    // 左上の「もどる」(Issue #235、Issue #343 でラベル変更):
    // 戻りナビゲーション級として BackButton をそのまま置く
    // (既定ラベル「もどる」、20px・左上・下線)。行き先が結果画面に
    // なったため、ラベル・想定幅・タップ判定は通常の「もどる」と
    // 同じ既定値でよい (TITLE_BACK_BUTTON_OPTIONS は使わない)。
    // 言語変更時のラベル差し替えは BackButton 自身の購読が担う。
    // 離脱時はエンコード・保持中の動画を破棄するため (Issue #352)、
    // コールバックは handleExit を経由させる。
    const exit = new BackButton(() => this.handleExit())
    this.exitButton = exit
    const navPos = backNavPosition(VIEW_W, VIEW_H)
    exit.x = navPos.x
    exit.y = navPos.y
    this.addChild(exit)
    for (const b of [back, playPause, forward]) this.addChild(b.container)
    this.layoutControlStack()

    // ハイライト一覧パネル (Issue #346): 盤面の上に重ねるオーバーレイ。
    // 暗転はリザルトと同じ UI_BG の薄敷きで、行は右下スタックと同じ
    // 作法 (枠なしテキスト行・右端アンカー) で並べる。閉じる導線は
    // 戻りナビゲーション級 (左上 20px の「もどる」、BackButton)。
    {
      const dim = new Graphics()
      dim
        .rect(-VIEW_W / 2, -VIEW_H / 2, VIEW_W, VIEW_H)
        .fill({ color: UI_BG, alpha: 0.55 })
      // 暗転がタップを遮断する (レビュー S2): 既定の 'passive' では
      // 下層のハイライト行へタップが透過し、パネル表示中に
      // openHighlightPanel が再入してページが 0 へ戻ってしまう。
      dim.eventMode = 'static'
      dim.hitArea = new Rectangle(-VIEW_W / 2, -VIEW_H / 2, VIEW_W, VIEW_H)
      this.highlightPanel.addChild(dim)
      const close = new BackButton(() => this.closeHighlightPanel(), {
        labelKey: 'back',
      })
      const navPos2 = backNavPosition(VIEW_W, VIEW_H)
      close.x = navPos2.x
      close.y = navPos2.y
      this.panelCloseButton = close
      this.highlightPanel.addChild(close)
      for (let i = 0; i < HIGHLIGHT_PANEL_PAGE_SIZE; i++) {
        const row = this.makeButton(
          '',
          640,
          HIGHLIGHT_PANEL_ROW_MAX_DISPLAY_WIDTH_PX,
          () => this.tapPanelRow(i)
        )
        this.panelRowButtons.push(row)
        this.panelRowHighlights.push(null)
        this.highlightPanel.addChild(row.container)
      }
      const none = new Text({
        text: t('replayHighlightNone'),
        style: buttonBaseStyle,
      })
      none.anchor.set(1, 0.5)
      this.panelNoneText = none
      this.highlightPanel.addChild(none)
      const prevPage = this.makeButton(
        t('replayHighlightPrevPage'),
        300,
        HIGHLIGHT_PANEL_PREV_BUTTON_MAX_DISPLAY_WIDTH_PX,
        () => this.turnHighlightPage(-1)
      )
      this.panelPrevButton = prevPage
      this.highlightPanel.addChild(prevPage.container)
      const nextPage = this.makeButton(
        t('replayHighlightNextPage'),
        300,
        HIGHLIGHT_PANEL_NEXT_BUTTON_MAX_DISPLAY_WIDTH_PX,
        () => this.turnHighlightPage(1)
      )
      this.panelNextButton = nextPage
      this.highlightPanel.addChild(nextPage.container)
      const shareAll = this.makeButton(
        t('replayShareAll'),
        640,
        HIGHLIGHT_PANEL_SHARE_ALL_MAX_DISPLAY_WIDTH_PX,
        () => this.startShareAllClips()
      )
      this.panelShareAllButton = shareAll
      this.highlightPanel.addChild(shareAll.container)
      this.highlightPanel.visible = false
      this.addChild(this.highlightPanel)
    }

    // 本シーンは main.ts が 1 度だけ生成して使い回すため、言語変更を
    // 購読して操作ボタンと表示中のステップ表示をその場で差し替える
    // (Issue #203 の購読と同じ流儀、Issue #199 でボタン化に追随)。
    this.unsubLanguage = onLanguageChange(() => {
      this.prevButton.text.text = t('replayPrev')
      this.playPauseButton.text.text = this.paused
        ? t('replayResume')
        : t('replayPause')
      this.nextButton.text.text = t('replayNext')
      this.kifuButton.text.text = t('kifuRow')
      this.highlightButton.text.text =
        this.recordingClip !== null
          ? this.creatingLabel()
          : t('replayHighlights')
      this.panelNoneText.text = t('replayHighlightNone')
      this.panelPrevButton.text.text = t('replayHighlightPrevPage')
      this.panelNextButton.text.text = t('replayHighlightNextPage')
      this.panelShareAllButton.text.text = t('replayShareAll')
      if (this.highlightPanelOpen) this.refreshHighlightPanel()
      // Issue #340: 判定幅は実測最大表示幅の定数 (全言語・全状態の
      // 最大) から決まるため、言語切替では引き直し不要。
      // 動画行のラベルは状態でも文言が変わるため、言語切替時は
      // 現在の状態に合わせて引き直す (Issue #345 / #352)。
      this.refreshVideoLabel()
      // 「もどる」のラベルは BackButton 自身の言語購読が差し替える。
      // ステップが読み込まれていればニキシー表示も更新する
      // (showStep はデータが無いとき内部で何もしない)。
      this.showStep()
    })
  }

  /**
   * タップ可能な枠なしテキスト行を作る (Issue #226)。
   * テキストは右端アンカー (1, 0.5) でコンテナ原点 (= スタックの
   * 右端) から左へ伸び、判定はスロット幅ぶん左へ張る矩形
   * (高さ 60px = 行ピッチ、Issue #228)。
   */
  private makeButton(
    label: string,
    slotWidthPx: number,
    maxDisplayWidthPx: number,
    onTap: () => void
  ): ControlButton {
    const container = new Container()
    const text = new Text({ text: label, style: buttonBaseStyle })
    text.anchor.set(1, 0.5)
    text.eventMode = 'static'
    text.cursor = 'pointer'
    text.hitArea = new Rectangle(
      -slotWidthPx,
      -CONTROL_HIT_HEIGHT_PX / 2,
      slotWidthPx,
      CONTROL_HIT_HEIGHT_PX
    )
    const button: ControlButton = {
      container,
      text,
      slotWidthPx,
      baseStyle: buttonBaseStyle,
      hoverStyle: buttonHoverStyle,
      hovered: false,
    }
    // Issue #340: 判定幅は max(下限 = スロット幅, 実効表示幅) で
    // 決める (#337 の原則)。実効表示幅は実行時計測ではなく実測
    // 記録の定数 (maxDisplayWidthPx) を使う (方式の選択理由は
    // 定数側のコメント参照)。
    this.applyButtonHitWidth(button, maxDisplayWidthPx)
    text.on('pointerover', () => {
      button.hovered = true
      text.style = button.hoverStyle
    })
    text.on('pointerout', () => {
      button.hovered = false
      text.style = button.baseStyle
    })
    text.on('pointertap', onTap)
    container.addChild(text)
    return button
  }

  /**
   * 操作行のタップ判定幅を実測最大表示幅の定数から決める
   * (Issue #340)。判定幅 = max(下限 = スロット幅, 実測最大表示幅)。
   *
   * 定数は全言語・全状態の最大値であるため、ラベル変更・言語切替
   * では再計算は不要。棋譜行 (50px → 45px) と前へ / 次へ行
   * (50px → 41px) も `setReplay` でスタイル対が差し替わるが、
   * それらの 50px 時点の定数 (棋譜 117.4 / 前へ 129.1 / 次へ 129.6)
   * は対戦時の実測最大 (105.7 / 105.9 / 106.3) の上側の上限に
   * なっており、全て下限未満のため引き直しは不要である。
   * ハイライト行 (Issue #346、50px → 17px) は Issue #353
   * レビュー S1 で一時停止 / 再生行の方式に揃え、対戦専用定数
   * (263.1) で引き直す: 従来は 50px 定数が対戦実最大の上側の
   * 上限であることを理由に据え置いていたが、Issue #353 で定数が
   * 下限 320 を超えたため、据え置くと対戦側の判定幅まで定数
   * そのもの (773.8) になり、対戦の実表示 (最大 263.1) と大きく
   * 乖離する。対戦専用定数 263.1 は下限 320 未満のため、対戦側
   * の判定幅は下限 320 になる。パネル行 (定数
   * 580.0 / 下限 640) とページ送り行 (定数 269.1 / 269.6、
   * 下限 300) はスタイル対の差し替え自体が無い。
   * 一時停止 / 再生行とハイライト行と動画行が、`setReplay` が
   * スタイル対の差し替えに合わせて状態ごとの定数で引き直す。
   * 実測値と導出根拠は PREV_BUTTON_MAX_DISPLAY_WIDTH_PX 等の
   * 定数コメント参照。現行フォントでは動画行 (263.0 > 下限 140、
   * シングル時) とハイライト行 (シングル 773.8 > 下限 320) を
   * 除き実測最大が全て下限未満のため、判定は下限
   * (140 / 240 / 640 / 300) のまま変わらない。動画行の判定幅は
   * シングルでは 263.0、対戦では下限 140 になる。ハイライト行は
   * シングル 773.8 / 対戦 320 (下限) になる。 */

  private applyButtonHitWidth(
    button: ControlButton,
    maxDisplayWidthPx: number
  ): void {
    const hitWidth = rowHitWidthPx(button.slotWidthPx, maxDisplayWidthPx)
    button.text.hitArea = new Rectangle(
      -hitWidth,
      -CONTROL_HIT_HEIGHT_PX / 2,
      hitWidth,
      CONTROL_HIT_HEIGHT_PX
    )
  }

  /**
   * 操作要素を右下の縦スタックへ配置する (Issue #226、Issue #318)。
   * スタックの右端・各行の中心 y は layout.ts の純粋ヘルパーが決め、
   * ボタンは上→下の順序で右端に揃えて並べる。各コンテナは
   * (右端, 行中心) に置き、テキストは右端アンカーで左へ伸びる。
   * 棋譜行がある場合は最上段に入り、既存 3 行 (前へ /
   * 一時停止・再生 / 次へ、最下行が次へ) の中心 y は 3 行時と
   * 同じまま、スタックが上へ 1 行ぶん伸びるだけである
   * (`replayControlsStack` は最下行の下端基準で逆算するため)。
   * Issue #354 以降、棋譜行がある場合だけ棋譜→前への境界に
   * 追加間隔 (`KIFU_PREV_EXTRA_GAP_PX`) が入り、棋譜行と
   * それより上の行がその分だけ上へずれる (下 3 行は不変)。
   */
  private layoutControlStack(): void {
    // 動画行 (対応可能なときだけ) → ハイライト行 (ハイライトが
    // 渡されたときだけ) → 棋譜行 (ハンドラがあるときだけ) → 既存
    // 3 行の順で上から積む。最下行基準の逆算のため、行が増えても
    // 既存行の中心 y は変わらず、スタックは上へだけ伸びる。
    const buttons: ControlButton[] = []
    if (this.videoSupported) buttons.push(this.videoButton)
    if (this.highlights !== null) buttons.push(this.highlightButton)
    if (this.kifuYamlHandler !== null) buttons.push(this.kifuButton)
    buttons.push(this.prevButton, this.playPauseButton, this.nextButton)
    // Issue #354: 棋譜行がある場合だけ、棋譜→前への境界に
    // KIFU_PREV_EXTRA_GAP_PX の追加間隔を入れる。境界より上
    // (動画 / ハイライト / 棋譜) だけが上へずれ、下 3 行
    // (前へ / 一時停止・再生 / 次へ) の中心 y は従来と完全に
    // 同じ。棋譜行が無い場合は境界自体が無いため options を
    // 渡さず、レイアウトは従来と完全に同一になる (動画 /
    // ハイライトと前への間隔は変えない)。対戦リプレイも本
    // メソッドを通るため同じ変更が効く。
    const hasKifuRow = this.kifuYamlHandler !== null
    const stack = replayControlsStack(
      VIEW_W,
      VIEW_H,
      CONTROL_HIT_HEIGHT_PX,
      buttons.length,
      hasKifuRow
        ? {
            extraGapPx: KIFU_PREV_EXTRA_GAP_PX,
            extraGapBeforeIndex: buttons.indexOf(this.prevButton),
          }
        : undefined
    )
    for (let i = 0; i < buttons.length; i++) {
      buttons[i].container.x = stack.rightX
      buttons[i].container.y = stack.rowCenterYs[i]
    }
  }

  /**
   * 再生データをセットする。`initialStates` がステップ 0、
   * `snapshots` (着手ごとの全プレイヤー局面) がそれに続く。
   * 入場時は自動再生 (一時停止しない) 状態に戻る。
   *
   * `onKifuYaml` (Issue #318) はこのリプレイの棋譜レコードに紐づく
   * ダウンロードハンドラ (main.ts が組み立てる)。渡された場合だけ
   * 棋譜行を表示する。省略した場合は
   * 前回分も含めてハンドラを解除し、棋譜行を消す (シーンは使い回す
   * ため、前の対局の棋譜が残ってはいけない)。
   *
   * `outcomes` (Issue #345) は着手ごとの再計算結果で、前進ステップ
   * の再生 SE の発音マッピングに使う。省略時は空 (= SE の根拠なし)
   * として扱う。
   *
   * Issue #352: 前リプレイのエンコード・保持動画は破棄し、新しい
   * リプレイではステップ確定後に全編エンコードを自動で開始する
   * (自動再生に追随する。開始失敗時は待機状態のまま)。
   */
  setReplay(
    initialStates: GameState[],
    snapshots: GameState[][],
    onKifuYaml?: () => void,
    outcomes?: readonly ComputedMoveOutcome[],
    extras?: ReplayExtras
  ): void {
    // 録画セッションの世代を進め、非同期で完了待ちの録画終了処理が
    // あっても新しいリプレイの状態を書き換えないようにする。
    this.recordingGeneration++
    // 録画中だったクリップは破棄する (新しいリプレイへ切り替わる)。
    if (this.recordingClip !== null) {
      this.recordingClip = null
      void this.opts.clipRecorder?.stop().catch(() => undefined)
      this.highlightButton.text.text = t('replayHighlights')
    }
    // 新しいリプレイは一括状態を持たないのでフィールドは落とす。
    // ただし stop() 待ち中の一括終了処理は、await の前に退避した
    // batch を正として完遂する (finishClipRecording 参照) ため、
    // この null 化で作成済み分が失われることはない。終了処理側も
    // 自分の退避分と同一のときだけフィールドを落とし、こちらで
    // 始まった新しい状態には触れない。
    this.clipBatch = null
    this.closeHighlightPanel()
    this.highlights = extras?.highlights ?? null
    this.highlightButton.container.visible = this.highlights !== null
    // 差し替え時は、前リプレイのエンコード・保持動画を破棄する
    // (Issue #352: 動画はそのリプレイを開いている間だけの保持で、
    // 別の対局へ持ち越さない。#345 の「停止して保存」は廃止)。
    this.discardVideo()

    this.outcomes = outcomes ?? []
    this.kifuYamlHandler = onKifuYaml ?? null
    this.kifuButton.container.visible = this.kifuYamlHandler !== null
    this.layoutControlStack()
    this.steps = [initialStates, ...snapshots]
    this.stepIndex = 0
    this.elapsedSinceStepMs = 0
    this.setPaused(false)
    for (const b of this.boards) b.destroy({ children: true })
    this.boards = []
    this.boardLayer.removeChildren()

    const playerCount = initialStates.length
    // Issue #252 / #317 波及: 対戦リプレイでは全行にスコープ例外
    // (一時停止 / 再生行 26px、棋譜行 45px、前へ / 次へ行 41px)
    // を適用し、シングルでは全行を共有の 50px へ戻す。
    const battle = playerCount === 2
    // Issue #252 レビュー N1: 差し替えの瞬間に hover していたら
    // hover 側のスタイルを選び直す (無条件に base を付けると
    // ポインタが再入場するまで hover グローが落ちてしまう)。
    const applyRowStyle = (
      button: ControlButton,
      base: TextStyle,
      hover: TextStyle
    ): void => {
      button.baseStyle = base
      button.hoverStyle = hover
      button.text.style = button.hovered ? button.hoverStyle : button.baseStyle
    }
    applyRowStyle(
      this.playPauseButton,
      battle ? battlePauseBaseStyle : buttonBaseStyle,
      battle ? battlePauseHoverStyle : buttonHoverStyle
    )
    applyRowStyle(
      this.kifuButton,
      battle ? battleKifuBaseStyle : buttonBaseStyle,
      battle ? battleKifuHoverStyle : buttonHoverStyle
    )
    applyRowStyle(
      this.highlightButton,
      battle ? battleHighlightBaseStyle : buttonBaseStyle,
      battle ? battleHighlightHoverStyle : buttonHoverStyle
    )
    applyRowStyle(
      this.videoButton,
      battle ? battleVideoBaseStyle : buttonBaseStyle,
      battle ? battleVideoHoverStyle : buttonHoverStyle
    )
    for (const stepButton of [this.prevButton, this.nextButton]) {
      applyRowStyle(
        stepButton,
        battle ? battleStepBaseStyle : buttonBaseStyle,
        battle ? battleStepHoverStyle : buttonHoverStyle
      )
    }
    // Issue #340: 一時停止 / 再生行は状態ごとの定数で判定幅を
    // 引き直す。ハイライト行も Issue #353 レビュー S1 で同じ方式
    // に揃え、対戦専用定数で引き直す。棋譜行・前へ / 次へ行も
    // スタイル対は差し替わるが、それらの 50px 時点の定数
    // (117.4 / 129.1 / 129.6) が対戦時の実測最大
    // (105.7 / 105.9 / 106.3) の上側の上限になっており、全て
    // 下限未満のため引き直しは不要である (理由の詳細は
    // applyButtonHitWidth 側のコメント参照)。
    this.applyButtonHitWidth(
      this.playPauseButton,
      battle
        ? PLAY_PAUSE_BUTTON_BATTLE_MAX_DISPLAY_WIDTH_PX
        : PLAY_PAUSE_BUTTON_MAX_DISPLAY_WIDTH_PX
    )
    // Issue #352: 動画行も一時停止 / 再生行と同じく、対戦側の
    // 定数 (105.2、下限未満) で判定幅を引き直す。シングルでは
    // 263.0、対戦では下限 140 のままになる。
    this.applyButtonHitWidth(
      this.videoButton,
      battle
        ? VIDEO_BUTTON_BATTLE_MAX_DISPLAY_WIDTH_PX
        : VIDEO_BUTTON_MAX_DISPLAY_WIDTH_PX
    )
    this.applyButtonHitWidth(
      this.highlightButton,
      battle
        ? HIGHLIGHT_BUTTON_BATTLE_MAX_DISPLAY_WIDTH_PX
        : HIGHLIGHT_BUTTON_MAX_DISPLAY_WIDTH_PX

    )
    const boardW = (initialStates[0]?.cols ?? 0) * CELL_SIZE
    const boardH = (initialStates[0]?.rows ?? 0) * CELL_SIZE
    // ライブのゲーム画面と同じレイアウト関数で盤面左上 (ビュー座標) を
    // 決め、シーン中心原点へ変換する。Next パネルは PlayerBoard が
    // 盤面右外へ自前で置く (対戦では P1 のパネルが 2 盤面の間に収まる)。
    const positions =
      playerCount === 2
        ? (() => {
            const v = battleLayout(boardW, boardH)
            return [
              { x: v.p1BoardX, y: v.boardY },
              { x: v.p2BoardX, y: v.boardY },
            ]
          })()
        : [singleLayout('landscape', boardW, boardH)].map(l => ({
            x: l.boardX,
            y: l.boardY,
          }))
    for (let p = 0; p < playerCount; p++) {
      const board = new PlayerBoard({}, null, { snapRenderer: true })
      board.initWithState(initialStates[p])
      // 凍結して以後は描画のみ (落下・連鎖・スポーンは進めない)。
      board.freezeForResult()
      board.x = positions[p].x - VIEW_W / 2
      board.y = positions[p].y - VIEW_H / 2
      this.boards.push(board)
      this.boardLayer.addChild(board)
    }
    this.buildNixieDisplays(playerCount, boardW, boardH)
    this.showStep()
    // Issue #352: リプレイを開いた時点で全編エンコードを自動で
    // 開始する (裏で自動再生して録画する形: 再生は上の
    // setPaused(false) で既に始まっており、エンコードは画面の
    // 再生に追随する)。開始に失敗しても待機状態のままで、
    // 動画行タップで手動開始できる。
    if (this.videoSupported && this.steps.length > 0) {
      if (!this.startVideoEncoding()) {
        // Issue #352 レビュー M1: 失敗の理由が「前リプレイの停止
        // 処理中 (レコーダがまだ録画中)」の場合だけ自動開始を
        // 保留し、終了通知で再試行する。それ以外の失敗 (非対応・
        // 開始自体の失敗) は従来どおり待機のままにする。
        this.videoAutoStartPending =
          this.opts.videoRecorder?.isRecording() ?? false
      }
    }
    // ハイライトパネルは常に最前面に保つ (表示器より上)。
    this.addChild(this.highlightPanel)
  }
  /**
   * 保留中の自動開始の再試行 (Issue #352 レビュー M1)。レコーダの
   * 終了通知ごとに最大 1 回だけ試す。成功すれば保留は解ける
   * (`startVideoEncoding` が落とす)。再試行も停止処理中で失敗した
   * 場合は保留を維持して次の終了通知を待つ。停止処理中以外の理由
   * で失敗した場合は保留を落とし、待機 (動画行タップが再試行口)
   * に確定させる。
   */
  private retryPendingVideoAutoStart(): void {
    if (!this.videoAutoStartPending) return
    if (this.startVideoEncoding()) return
    this.videoAutoStartPending =
      this.opts.videoRecorder?.isRecording() ?? false
  }

  /**
   * ニキシー表示器をライブのゲーム画面と同じ位置に置く
   * (Issue #228 追加指示)。シングルは GameScene の score 表示と
   * 同じアンカー・帯フィット、対戦は BattleScene と同じ
   * `battleNixieLayout` の配置 (ビュー左上原点 → 中心原点へ変換)。
   * 前回の表示器は破棄して作り直す。
   */
  private buildNixieDisplays(
    playerCount: number,
    boardW: number,
    boardH: number
  ): void {
    for (const d of [
      this.singleDisplay,
      this.p1Display,
      this.p2Display,
      this.timeDisplay,
    ]) {
      if (d) {
        this.removeChild(d)
        d.destroy({ children: true })
      }
    }
    this.singleDisplay = null
    this.p1Display = null
    this.p2Display = null
    this.timeDisplay = null
    if (playerCount === 2) {
      const v = battleNixieLayout(boardW, boardH)
      const p1 = new NixieScoreDisplay({
        mode: 'score',
        scale: BATTLE_NIXIE_SCALE,
        accentColor: UI_P1,
      })
      p1.x = v.p1Score.x - VIEW_W / 2
      p1.y = v.p1Score.y - VIEW_H / 2
      const p2 = new NixieScoreDisplay({
        mode: 'score',
        scale: BATTLE_NIXIE_SCALE,
        accentColor: UI_P2,
      })
      p2.x = v.p2Score.x - VIEW_W / 2
      p2.y = v.p2Score.y - VIEW_H / 2
      const time = new NixieScoreDisplay({
        mode: 'time',
        scale: BATTLE_NIXIE_TIME_SCALE,
      })
      time.x = v.time.x - VIEW_W / 2
      time.y = v.time.y - VIEW_H / 2
      this.p1Display = p1
      this.p2Display = p2
      this.timeDisplay = time
      this.addChild(p1, p2, time)
    } else {
      const layout = singleLayout('landscape', boardW, boardH)
      const display = new NixieScoreDisplay({ mode: 'full', scale: 1 })
      const anchor = scoreDisplayAnchor(VIEW_W, layout.boardX, layout.boardY)
      display.fitToBandHeight(layout.boardY - SCORE_TOP_PX)
      // アンカーは盤面原点基準の表示器の右上 (GameScene.layoutScoreDisplay
      // と同じ規約)。盤面のシーン位置へ足し、ユニット幅ぶん左へずらす。
      display.x = layout.boardX - VIEW_W / 2 + anchor.x - display.unitWidth
      display.y = layout.boardY - VIEW_H / 2 + anchor.y
      this.singleDisplay = display
      this.addChild(display)
    }
  }

  /** 現在のニキシー手数文字列 (プレイヤー別、テスト・観測用)。 */
  getNixieMovesString(playerIndex = 0): string | null {
    const display =
      playerIndex === 1
        ? this.p2Display
        : (this.singleDisplay ?? this.p1Display)
    return display ? display.getMovesString() : null
  }

  /** 現在のニキシースコア文字列 (プレイヤー別、テスト・観測用)。 */
  getNixieScoreString(playerIndex = 0): string | null {
    const display =
      playerIndex === 1
        ? this.p2Display
        : (this.singleDisplay ?? this.p1Display)
    return display ? display.getScoreString() : null
  }

  /** 左上の「もどる」(テスト・観測用、Issue #235)。 */
  get backButton(): BackButton {
    return this.exitButton
  }

  /** 棋譜ダウンロード行 (テスト・観測用、Issue #318)。 */
  get kifuDownloadButton(): ControlButton {
    return this.kifuButton
  }

  /** 動画行 (テスト・観測用、Issue #345 / #352)。 */
  get videoRecordButton(): ControlButton {
    return this.videoButton
  }

  /** 動画行が出ているか (レコーダ注入 + この環境で対応可能、Issue #345)。 */
  get hasVideoRecording(): boolean {
    return this.videoSupported
  }

  /** 録画中か (Issue #345)。 */
  get isVideoRecording(): boolean {
    return this.opts.videoRecorder?.isRecording() ?? false
  }

  /**
   * 動画の状態 (Issue #352、テスト・観測用): エンコード中
   * (encoding) / 完成した動画を保持中 (ready) / 待機 (idle)。
   * 停止処理中 (onstop 未着) はエンコード中のままになる。
   */
  get videoState(): 'idle' | 'encoding' | 'ready' {
    if (this.isVideoRecording) return 'encoding'
    if (this.encodedVideo !== null) return 'ready'
    return 'idle'
  }

  /** 完成した動画を保持しているか (Issue #352、テスト・観測用)。 */
  get hasEncodedVideo(): boolean {
    return this.encodedVideo !== null
  }

  /** 現在のリプレイに棋譜ダウンロード行が出ているか (Issue #318)。 */
  get hasKifuDownload(): boolean {
    return this.kifuYamlHandler !== null
  }

  /** ハイライト行 (テスト・観測用、Issue #346)。 */
  get highlightsButton(): ControlButton {
    return this.highlightButton
  }

  /** 現在のリプレイにハイライト行が出ているか (Issue #346)。 */
  get hasHighlights(): boolean {
    return this.highlights !== null
  }

  /** 現在のハイライト一覧 (テスト・観測用、Issue #346)。 */
  get currentHighlights(): readonly ReplayHighlight[] | null {
    return this.highlights
  }

  /** ハイライト一覧パネルが開いているか (Issue #346)。 */
  get isHighlightPanelOpen(): boolean {
    return this.highlightPanelOpen
  }

  /** ハイライト一覧パネルの現在のページ (0 始まり、Issue #346)。 */
  get highlightPanelPageIndex(): number {
    return this.highlightPanelPage
  }

  /** ハイライト一覧パネルの行ボタン (テスト・観測用、Issue #346)。 */
  get highlightPanelButtons(): ControlButton[] {
    return this.panelRowButtons
  }

  /** ハイライト一覧パネルの「全部シェア」行 (テスト・観測用、Issue #346)。 */
  get highlightPanelShareAllButton(): ControlButton {
    return this.panelShareAllButton
  }

  /** ハイライト一覧パネルの閉じるボタン (テスト・観測用、Issue #346)。 */
  get highlightPanelCloseButton(): BackButton {
    return this.panelCloseButton
  }

  /** クリップ録画中か (Issue #346)。 */
  get isRecordingClip(): boolean {
    return this.recordingClip !== null
  }

  /** 現在のステップ番号 (0 = 初期局面)。 */
  get currentStep(): number {
    return this.stepIndex
  }

  /** 総ステップ数 (初期局面を含む)。 */
  get stepCount(): number {
    return this.steps.length
  }

  /** 自動送りが一時停止中か (Issue #199)。 */
  get isPaused(): boolean {
    return this.paused
  }

  /**
   * 自動送りの一時停止 / 再開を切り替える。
   *
   * Issue #352: エンコード中の手動操作はエンコード取消 (破棄) に
   * なるため、入口で録画を破棄する。取消フックはユーザー操作の
   * 入口 (本メソッド / `stepForward` / `stepBack`) にだけ置き、
   * 内部的な状態変更 (`setReplay` 自身の一時停止解除や自動送り)
   * が使う `setPaused` には置かない。
   */
  togglePlayPause(): void {
    if (this.highlightPanelOpen || this.recordingClip !== null) return
    this.cancelVideoEncoding()
    this.setPaused(!this.paused)
  }

  /**
   * 動画行のラベルを状態へ追随させる (Issue #352)。行は状態表示と
   * 導線を兼ねる: エンコード中は「作成中」、ready では共有できる
   * 環境で「シェア」・できない環境で「保存」、それ以外は「動画」。
   */
  private refreshVideoLabel(): void {
    if (this.isVideoRecording) {
      this.videoButton.text.text = t('replayVideoEncoding')
    } else if (this.encodedVideo !== null) {
      this.videoButton.text.text = this.canShareEncodedVideo()
        ? t('replayVideoShare')
        : t('replayVideoSave')
    } else {
      this.videoButton.text.text = t('replayVideo')
    }
  }

  /** 保持中の動画をこの環境でファイル共有できるか (Issue #352)。 */
  private canShareEncodedVideo(): boolean {
    const share = this.opts.videoShare
    const video = this.encodedVideo
    if (!share || video === null) return false
    try {
      return share.canShareFile(video.blob, video.filename)
    } catch {
      return false
    }
  }

  /**
   * 動画行のタップ (Issue #352)。意味は状態で変わる:
   * - エンコード中: エンコード取消 (破棄)
   * - ready: 共有 (主導線) またはダウンロード (フォールバック)
   * - 待機: step 0 へ戻して自動再生しながらエンコードを開始する
   *   (#345 の手動開始。自動開始が失敗したときの再試行口でもある)
   *
   * 待機からの開始に失敗した場合は状態を一切変えない (先に開始を
   * 試し、成功してからステップと再生状態を動かす)。
   *
   * #352 の動画エンコードと #346 のクリップ作成は相互排他 (Issue
   * #346 レビュー M1): クリップ作成中 (単発・一括とも) は動画行を
   * 受け付けない — step 0 へのシーク + エンコード開始が作成中
   * クリップのタイムラインを壊すため。パネル表示中も同様 (動画行
   * は暗転の下層で通常は届かないが、入口でも二重に守る)。
   * エンコード中はパネルは開いておらずクリップ作成も始まって
   * いないため、この入口ガードが取消の経路を塞ぐことはない。
   */
  handleVideoRowTap(): void {
    if (this.highlightPanelOpen || this.recordingClip !== null) return

    if (!this.videoSupported) return
    if (this.isVideoRecording) {
      this.cancelVideoEncoding()
      return
    }
    if (this.encodedVideo !== null) {
      this.shareOrDownloadEncodedVideo()
      return
    }
    if (this.steps.length === 0) return
    if (!this.startVideoEncoding()) return
    this.stepIndex = 0
    this.elapsedSinceStepMs = 0
    this.recordingTailMs = 0
    this.showStep()
    this.setPaused(false)
    this.refreshVideoLabel()
  }

  /**
   * エンコードを開始する (Issue #352)。成功したら true。
   * `setReplay` の自動開始と動画行タップの手動開始の共通部
   * (ステップの頭出しは手動開始側だけが開始成功後に行う)。
   */
  private startVideoEncoding(): boolean {
    if (!this.videoSupported) return false
    const recorder = this.opts.videoRecorder
    if (!recorder) return false
    if (!recorder.start()) return false
    this.videoStopRequested = false
    // 開始が成功したら保留は解ける (手動開始・再試行共通)。
    this.videoAutoStartPending = false
    // 世代ガード: このセッションの完了だけを受け入れる。
    this.expectedVideoSession = recorder.sessionId()
    this.refreshVideoLabel()
    return true
  }

  /**
   * エンコード取消 (Issue #352)。エンコード中の手動操作
   * (一時停止 / 再生・前へ・次へ・動画行) の入口から呼ぶ。録画は
   * 破棄停止し、動画は保持しない。エンコード中でなければ何も
   * しない (ready の保持には影響しない)。ラベルは破棄停止の
   * 完了通知でも引き直される。
   */
  private cancelVideoEncoding(): void {
    // Issue #352 レビュー M1: 保留中の自動開始も取消の対象
    // (手動操作 = 取消の判断記録は videoAutoStartPending 参照)。
    // 録画中でなくても保留だけは落とす。
    this.videoAutoStartPending = false
    if (!this.isVideoRecording) return
    this.videoStopRequested = true
    // 世代ガード: 取消したセッションの遅延完了は受け入れない。
    this.expectedVideoSession = null
    this.opts.videoRecorder?.abort()
    this.refreshVideoLabel()
  }

  /**
   * 完成した動画の受け取り (Issue #352)。レコーダの完了 callback
   * から main.ts 経由で呼ばれる。Blob は最大 1 個だけ保持し、
   * ready 状態の根拠になる。保存 / 共有はここでは行わない
   * (ready 状態で動画行がタップされたときに行う)。
   *
   * 世代ガード: 同伴された世代番号が、現在受け入れ可能な
   * セッション (`expectedVideoSession`) と一致する場合だけ保持
   * する。差し替え・離脱・破棄を跨いだ旧セッション由来の遅延
   * 完了は黙って捨てる (保持せず・ready 化せず・ラベルにも影響
   * させない)。
   */
  acceptEncodedVideo(blob: Blob, filename: string, sessionId: number): void {
    if (
      this.expectedVideoSession === null ||
      sessionId !== this.expectedVideoSession
    ) {
      return
    }
    // 受け入れは 1 セッションにつき 1 回だけ。
    this.expectedVideoSession = null
    this.encodedVideo = { blob, filename }
    this.refreshVideoLabel()
  }

  /**
   * ready 状態の動画行タップ (Issue #352): 共有できる環境では
   * Web Share API のファイル共有 (主導線)、できない環境では
   * ダウンロード (フォールバック)。どちらも保持は続け、繰り返し
   * 使える。共有はタップのジェスチャから直接呼び、シート表示中
   * の再タップ (再入) は無視する。シートのキャンセル
   * (AbortError) を含め、共有の成否で状態は変わらない。
   */
  private shareOrDownloadEncodedVideo(): void {
    const video = this.encodedVideo
    if (video === null) return
    if (this.videoShareInFlight) return
    const share = this.opts.videoShare
    if (share && this.canShareEncodedVideo()) {
      this.videoShareInFlight = true
      let result: Promise<void>
      try {
        result = share.shareFile(video.blob, video.filename)
      } catch {
        this.videoShareInFlight = false
        return
      }
      result.then(
        () => {
          this.videoShareInFlight = false
        },
        () => {
          // AbortError (シートのキャンセル) はエラー扱いしない。
          // その他の失敗でも ready のまま (状態遷移しない)。
          this.videoShareInFlight = false
        }
      )
      return
    }
    this.opts.onDownloadVideo?.(video.blob, video.filename)
  }

  /**
   * エンコードの完了停止 (Issue #352)。最終ステップ表示後の
   * tail 経過で `update` から呼ぶ。停止が完了するとレコーダの
   * 完了 callback 経由で Blob を受け取り、ready になる。
   * 停止処理中はエンコード中表示のままで、ラベルは完了受け取り
   * と終了通知で引き直される。
   */
  private completeVideoEncoding(): void {
    if (!this.isVideoRecording) return
    if (this.videoStopRequested) return
    this.videoStopRequested = true
    this.opts.videoRecorder?.stop()
    this.refreshVideoLabel()
  }

  /**
   * 動画の破棄 (Issue #352)。エンコード中なら破棄停止し、ready
   * なら保持中の Blob を捨てる。「もどる」離脱・`setReplay`
   * 差し替え・destroy の共通後始末 (#345 の「離脱時に停止して
   * 保存」は廃止した)。
   */
  private discardVideo(): void {
    this.cancelVideoEncoding()
    // 世代ガード: 破棄した時点で未着の完了は受け入れない
    // (エンコード中でない ready 破棄でも明示的に無効化する)。
    this.expectedVideoSession = null
    if (this.encodedVideo !== null) {
      this.encodedVideo = null
      this.refreshVideoLabel()
    }
  }

  /**
   * 終了経路 (Issue #352): エンコード・保持中の動画を破棄して
   * から終了する。
   */
  private handleExit(): void {
    // ハイライトパネル表示中・クリップ作成中は離脱しない
    // (Issue #346: パネルはパネル側の「もどる」で閉じ、クリップ
    // 作成は完了まで待つ)。
    if (this.highlightPanelOpen || this.recordingClip !== null) return
    this.discardVideo()
    this.opts.onExit()
  }

  private setPaused(paused: boolean): void {
    this.paused = paused
    this.elapsedSinceStepMs = 0
    this.recordingTailMs = 0
    this.playPauseButton.text.text = paused
      ? t('replayResume')
      : t('replayPause')
    // Issue #340: 判定幅の定数は PAUSE / RESUME 両状態の最大
    // (en 'RESUME') で決めてあるため、ラベル切替では引き直し不要。
  }

  /**
   * 手動で 1 手進める (末尾では止まる)。
   *
   * Issue #318 追加指示: 手動のステップ移動は自動ポーズを伴う
   * (「前、後を選んだら自動的にポーズもかかるべき」)。画面の行からも
   * キーボード (←/→) からも本メソッドを通るため、どちらでも同じく
   * ポーズし、その手に留まる。再開は一時停止 / 再生行
   * (`togglePlayPause`) からで、ラベルは `setPaused` が追随させる。
   * 末尾で進めない場合も操作自体でポーズする (自動送りは末尾では
   * 元々進まないため見た目の差は無いが、意味は一貫させる)。
   * 自動送り (`update`) は本メソッドではなく `advanceStep` を使う。
   *
   * `setPaused(true)` は無条件である (レビュー question への回答):
   * `setReplay` 前 (steps が空) の手動ステップでもポーズするが、
   * これは先頭 / 末尾で動けない場合もポーズする一貫性
   * (N318-RP-05 / 06 で固定) と同列の意図的な仕様である。
   * 「動けたときだけポーズする」条件分岐にすると、操作したのに
   * ポーズ状態が場合によって違う、という非一貫な挙動になるため、
   * 動けるかどうかを見てポーズを省くことはしない。
   *
   * Issue #352: エンコード中の手動ステップはエンコード取消
   * (破棄) を伴う (入口で `cancelVideoEncoding` を呼ぶ。自動送り
   * の `advanceStep` は通らないため取消にならない)。
   */
  stepForward(): void {
    if (this.highlightPanelOpen || this.recordingClip !== null) return
    this.cancelVideoEncoding()
    this.setPaused(true)
    this.advanceStep()
  }

  /**
   * 手動で 1 手戻す (先頭では止まる)。自動ポーズは `stepForward`
   * と同じ (無条件の `setPaused(true)` を含む)。エンコード取消も
   * `stepForward` と同じ (Issue #352)。
   */
  stepBack(): void {
    if (this.highlightPanelOpen || this.recordingClip !== null) return
    this.cancelVideoEncoding()
    this.setPaused(true)
    this.retreatStep()
  }

  /** 自動送り専用の 1 手前進 (ポーズ状態には触らない、末尾では止まる)。 */
  private advanceStep(): void {
    if (this.stepIndex < this.steps.length - 1) {
      this.stepIndex++
      this.elapsedSinceStepMs = 0
      this.recordingTailMs = 0
      this.showStep()
      this.playStepSe()
    }
  }

  /** 手動後退の 1 手後退 (`advanceStep` の対、先頭では止まる)。 */
  private retreatStep(): void {
    if (this.stepIndex > 0) {
      this.stepIndex--
      this.elapsedSinceStepMs = 0
      this.recordingTailMs = 0
      this.showStep()
    }
  }

  /**
   * 前進ステップの再生 SE (Issue #345)。自動送り (`advanceStep`) と
   * 手動の前進 (`stepForward`) のどちらもここを通り、後退・初期
   * 表示では鳴らさない。発音はその手の再計算結果で決める:
   * 消去ありは `block-clear` (2 連鎖以上なら `chain-up` も)、
   * 消去なしは `block-land`。SoundManager 未注入・結果未提供の
   * リプレイでは無音 (従来通り)。
   */
  private playStepSe(): void {
    const sm = this.opts.soundManager
    if (!sm) return
    const outcome = this.outcomes[this.stepIndex - 1]
    if (!outcome) return
    if (outcome.cleared > 0) {
      sm.playSfx('block-clear')
      if (outcome.chains >= 2) sm.playSfx('chain-up')
    } else {
      sm.playSfx('block-land')
    }
  }

  /**
   * 駆動 (main の Ticker から、リプレイ画面がアクティブな間だけ
   * 呼ばれる)。自動送りは一時停止中・末尾では進まない (巻き戻さない)。
   * 盤面の描画更新 (水面・泡などの演出) は一時停止中も続ける。
   */
  update(deltaMS: number): void {
    if (this.steps.length > 0 && !this.paused && !this.highlightPanelOpen) {
      if (
        this.recordingClip !== null &&
        this.stepIndex >= this.recordingClip.endStep
      ) {
        // 録画の末尾の余韻: 終了ステップを 1 間隔ぶん保持してから止める。
        this.recordingClip.tailMs += deltaMS
        if (this.recordingClip.tailMs >= REPLAY_STEP_INTERVAL_MS) {
          void this.finishClipRecording()
        }
      } else if (this.stepIndex < this.steps.length - 1) {
        this.elapsedSinceStepMs += deltaMS
        if (this.elapsedSinceStepMs >= REPLAY_STEP_INTERVAL_MS) {
          this.advanceStep()
        }
      }
    }
    // エンコードの自動完了 (Issue #345 / #352): 最終ステップを
    // 表示してから 1 インターバル経過したら停止して完了させ、
    // Blob を保持して ready にする。ポーズ中は積算しない
    // (Issue #352 以降、ポーズ操作自体がエンコード取消になるため
    // エンコード中にポーズ状態へ入る経路は無いが、判定は従来
    // 通り残す)。
    if (
      this.isVideoRecording &&
      !this.paused &&
      this.steps.length > 0 &&
      this.stepIndex >= this.steps.length - 1
    ) {
      this.recordingTailMs += deltaMS
      if (this.recordingTailMs >= REPLAY_STEP_INTERVAL_MS) {
        this.completeVideoEncoding()
      }
    }
    const ticker = { deltaMS } as Ticker
    for (const b of this.boards) b.update(ticker)
    // ニキシー表示器の明滅 (時刻は凍結局面のまま、running=false)。
    for (const d of [
      this.singleDisplay,
      this.p1Display,
      this.p2Display,
      this.timeDisplay,
    ]) {
      d?.update(deltaMS, false)
    }
  }

  /** KeyboardManager の購読: ←/→ でステップ、Esc で終了 (画面に注記は出さない)。 */
  attachInputs(keyboard: KeyboardManager): () => void {
    const handler = (cmd: KeyboardCommand): void => {
      if (this.highlightPanelOpen) {
        if (cmd === 'cancel') this.closeHighlightPanel()
        return
      }
      if (this.recordingClip !== null) return
      switch (cmd) {
        case 'right':
        case 'confirm':
          this.stepForward()
          break
        // select4 は数字キー 4 (Issue #187)。再生中は従来通り左 (Issue #84)。
        case 'left':
        case 'select4':
          this.stepBack()
          break
        case 'cancel':
          this.handleExit()
          break
        default:
          break
      }
    }
    return keyboard.onCommand(handler)
  }

  // --------------------------------------------------------------------
  // ハイライト一覧とクリップ書き出し (Issue #346)
  // --------------------------------------------------------------------

  /** ハイライト一覧パネルを開く。 */
  openHighlightPanel(): void {
    // 表示中の再入はページをリセットしない (レビュー S2、暗転の
    // タップ遮断と併せた二重の防御)。
    if (this.highlightPanelOpen) return
    if (this.highlights === null || this.recordingClip !== null) return
    // #345 の動画録画中はハイライト導線を受け付けない (Issue #346
    // レビュー M1、相互排他): パネルの暗転オーバーレイ自体が
    // 録画中の動画へ写り込むため、開くこと自体を止める。
    if (this.isVideoRecording) return
    this.highlightPanelPage = 0
    this.highlightPanelOpen = true
    this.highlightPanel.visible = true
    this.refreshHighlightPanel()
  }

  /** ハイライト一覧パネルを閉じる。 */
  closeHighlightPanel(): void {
    this.highlightPanelOpen = false
    this.highlightPanel.visible = false
  }

  private highlightPageCount(): number {
    const count = this.highlights?.length ?? 0
    return Math.max(1, Math.ceil(count / HIGHLIGHT_PANEL_PAGE_SIZE))
  }

  private turnHighlightPage(delta: number): void {
    const next = this.highlightPanelPage + delta
    if (next < 0 || next >= this.highlightPageCount()) return
    this.highlightPanelPage = next
    this.refreshHighlightPanel()
  }

  private tapPanelRow(index: number): void {
    const highlight = this.panelRowHighlights[index]
    if (highlight) this.selectHighlight(highlight)
  }

  /**
   * パネルの行を現在のページで組み直す。
   * 行は右下スタックと同じ作法で右端アンカーに並び、最下行の下端を
   * 基準に上へ伸びる。行サイズは 50px のまま: 最長ラベル
   * (対戦・ピンチ脱出・en「P2 PINCH ESCAPE 59:59」、M:SS 時点の
   * 実測) でも 50px 時点の実測 580.0px でビュー幅 (800px) の
   * 内側に収まるため、スコープ例外は要らない (DESIGN.md §3
   * 参照)。レビュー N2 で時刻は M:SS.t 形式になった。受入再実測
   * では M:SS.t 形の最長ラベルがフォールバックフォント系で
   * 633.6px (正準系換算 ≈606px) だったため、下限は 640 へ
   * 引き上げたが、判定は下限のまま変わらない。
   */
  private refreshHighlightPanel(): void {
    const highlights = this.highlights ?? []
    const battle = this.boards.length === 2
    const start = this.highlightPanelPage * HIGHLIGHT_PANEL_PAGE_SIZE
    const pageItems = highlights.slice(start, start + HIGHLIGHT_PANEL_PAGE_SIZE)
    const rows: {
      x: number
      y: number
      set: (x: number, y: number) => void
    }[] = []
    pageItems.forEach((highlight, i) => {
      const button = this.panelRowButtons[i]
      button.container.visible = true
      button.text.text = highlightRowLabel(highlight, battle)
      this.panelRowHighlights[i] = highlight
      rows.push({
        x: 0,
        y: 0,
        set: (x, y) => {
          button.container.x = x
          button.container.y = y
        },
      })
    })
    for (let i = pageItems.length; i < this.panelRowButtons.length; i++) {
      this.panelRowButtons[i].container.visible = false
      this.panelRowHighlights[i] = null
    }
    this.panelNoneText.visible = highlights.length === 0
    if (highlights.length === 0) {
      const none = this.panelNoneText
      rows.push({
        x: 0,
        y: 0,
        set: (x, y) => {
          none.x = x
          none.y = y
        },
      })
    }
    // 「全部シェア」行 (Issue #346 計画追加): ハイライトが 2 件
    // 以上で、GIF レコーダがあるときだけ出す (1 件では個別の
    // 書き出しと重複するため。判断は DESIGN.md §3 に記録)。
    const shareAllButton = this.panelShareAllButton
    const showShareAll =
      highlights.length >= 2 && this.opts.clipRecorder != null
    shareAllButton.container.visible = showShareAll
    if (showShareAll) {
      rows.push({
        x: 0,
        y: 0,
        set: (x, y) => {
          shareAllButton.container.x = x
          shareAllButton.container.y = y
        },
      })
    }
    const pageCount = this.highlightPageCount()
    const showPrev = this.highlightPanelPage > 0
    const showNext = this.highlightPanelPage < pageCount - 1
    this.panelPrevButton.container.visible = showPrev
    this.panelNextButton.container.visible = showNext
    for (const [button, show] of [
      [this.panelPrevButton, showPrev],
      [this.panelNextButton, showNext],
    ] as const) {
      if (!show) continue
      rows.push({
        x: 0,
        y: 0,
        set: (x, y) => {
          button.container.x = x
          button.container.y = y
        },
      })
    }
    const stack = replayControlsStack(
      VIEW_W,
      VIEW_H,
      CONTROL_HIT_HEIGHT_PX,
      rows.length
    )
    rows.forEach((row, i) => row.set(stack.rightX, stack.rowCenterYs[i]))
  }

  /**
   * ハイライトを 1 件選ぶ (Issue #346)。
   *
   * パネルを閉じ、GIF レコーダがある場合は場面の
   * {@link CLIP_BEFORE_STEPS} 手前へシークしてキャプチャ開始 +
   * 自動再生し、{@link CLIP_AFTER_STEPS} 手後まで進んだら
   * (末尾の余韻の後) 止めて GIF を書き出す (シェアが基本、
   * 未対応ではダウンロード)。レコーダが無い環境ではクリップ
   * 書き出しを行わず、その場面へシークして一時停止するだけである。
   */
  selectHighlight(highlight: ReplayHighlight): void {
    if (this.recordingClip !== null) return
    // 動画録画中は受け付けない (Issue #346 レビュー M1、相互排他):
    // シーク + 自動再生が録画中の動画を壊す。パネル経由では録画中
    // にパネル自体が開かないため通常は届かないが、入口でも守る。
    if (this.isVideoRecording) return
    this.closeHighlightPanel()
    if (this.steps.length === 0) return
    if (!this.opts.clipRecorder) {
      this.stepIndex = Math.min(highlight.stepIndex, this.steps.length - 1)
      this.setPaused(true)
      this.showStep()
      return
    }
    this.beginClip(highlight, null)
  }

  /**
   * 「全部シェア」行のタップ (Issue #346 計画追加)。パネルを閉じ、
   * 全ハイライトの GIF を順に作成してから、まとめて 1 回で共有
   * する (フォールバックは ZIP 1 ファイルのダウンロード)。
   * 作成中はハイライト行のラベルに進捗 (ハイライト作成中 n/総数) を出す。
   * 終わったら最後に作成したハイライトのステップで一時停止する。
   */
  startShareAllClips(): void {
    if (this.recordingClip !== null) return
    // 動画録画中は受け付けない (Issue #346 レビュー M1、相互排他、
    // selectHighlight と同じ理由)。
    if (this.isVideoRecording) return
    const highlights = this.highlights
    if (highlights === null || highlights.length < 2) return
    if (!this.opts.clipRecorder) return
    this.closeHighlightPanel()
    if (this.steps.length === 0) return
    const [first, ...rest] = highlights
    const batch = {
      queue: [...rest],
      files: [] as { highlight: ReplayHighlight; blob: Blob }[],
      total: highlights.length,
      done: 0,
    }
    this.clipBatch = batch
    this.beginClip(first, batch)
  }

  /**
   * ハイライト行の作成中ラベル (Issue #346 / #353)。一括作成中は
   * 進捗サフィックス (n/総数) が付く。進捗は `clipBatch` の
   * done / total から都度組み立てるため、言語切替ハンドラから
   * 再適用してもサフィックスが落ちない (Issue #353 レビュー
   * S3: 以前は言語切替で素の `replayCreating` に戻り、一括作成中
   * でも進捗が消えていた)。単発作成中は従来通りサフィックス
   * なし。
   */
  private creatingLabel(): string {
    const batch = this.clipBatch
    return batch !== null
      ? `${t('replayCreating')} ${batch.done + 1}/${batch.total}`
      : t('replayCreating')
  }

  /**
   * クリップ作成を 1 件開始する (Issue #346)。場面の
   * {@link CLIP_BEFORE_STEPS} 手前へシークしてレコーダ開始 + 自動
   * 再生し、{@link CLIP_AFTER_STEPS} 手後まで進んだら (末尾の余韻の
   * 後) `finishClipRecording` が止めて書き出す。`batch` が渡された
   * 場合は一括作成の 1 件として扱い、ラベルに進捗を出す。
   * レコーダの開始に失敗した場合はその場面へシークして一時停止
   * するだけに倒し、一括作成は中断する。ただし一括作成の途中で
   * 失敗した場合は、作成済みの `batch.files` を黙って捨てない:
   * 世代 stale 時の一括 (レビュー N3、`finishClipRecording` 参照)
   * と同じ扱いで、蓄積済みファイルがある場合は
   * `deliverClipBatch` の経路で完遂させる (世代が現行なら
   * share を試み、ダメなら ZIP ダウンロード。世代が stale なら
   * ZIP ダウンロード)。ファイルが 0 件なら何も渡さない。
   * その後に従来どおりの状態復帰 (シーク + 一時停止、ラベル
   * 復帰) を行う。
   */
  private beginClip(
    highlight: ReplayHighlight,
    batch: typeof this.clipBatch
  ): void {
    const recorder = this.opts.clipRecorder
    if (!recorder) return
    const startStep = Math.max(0, highlight.stepIndex - CLIP_BEFORE_STEPS)
    const endStep = Math.min(
      this.steps.length - 1,
      highlight.stepIndex + CLIP_AFTER_STEPS
    )
    if (!recorder.start()) {
      if (batch !== null) this.clipBatch = null
      if (batch !== null && batch.files.length > 0) {
        // 一括作成の途中失敗: 作成済み分を完遂させてから状態復帰
        // する (上の doc コメント参照)。書き出しの完了待ちの間に
        // 世代が進んでいたら、新しいリプレイの状態には触れない
        // (書き出し自体は ZIP に落として完遂する)。
        const generation = this.recordingGeneration
        void (async () => {
          await this.deliverClipBatch(
            batch.files,
            recorder.extension,
            generation === this.recordingGeneration
          )
          if (generation !== this.recordingGeneration) return
          this.highlightButton.text.text = t('replayHighlights')
          this.stepIndex = Math.min(highlight.stepIndex, this.steps.length - 1)
          this.setPaused(true)
          this.showStep()
        })()
        return
      }
      this.stepIndex = Math.min(highlight.stepIndex, this.steps.length - 1)
      this.setPaused(true)
      this.showStep()
      return
    }
    // 新しい録画セッションとして世代を進める (完了待ちの旧終了処理が
    // あれば、それを stale として新しい録画へ触れさせない)。
    this.recordingGeneration++
    this.recordingClip = { highlight, endStep, tailMs: 0 }
    this.highlightButton.text.text = this.creatingLabel()
    this.stepIndex = startStep
    this.setPaused(false)
    this.showStep()
  }

  /**
   * 作成した GIF 1 件を書き出す (Issue #346 計画追加: シェアが基本)。
   * ファイル共有が可能なら `navigator.share` で OS のシェアシートを
   * 開き、未対応 / それ以外の失敗ではダウンロードへフォールバック
   * する。ユーザーのキャンセルでは何もしない。
   */
  private async deliverClip(
    highlight: ReplayHighlight,
    blob: Blob,
    extension: string,
    allowShare: boolean
  ): Promise<void> {
    const filename = clipFilename(highlight, extension)
    // 世代が進んでいる (作成中に setReplay された) 場合はシェア
    // シートを出さず、ダウンロードに落とす (レビュー N3: 古い
    // リプレイのシェアシートを不意に出さない。作成自体は完遂する)。
    if (allowShare) {
      const file = new File([blob], filename, { type: 'image/gif' })
      const outcome = await shareFiles([file])
      if (outcome !== 'unsupported' && outcome !== 'failed') return
    }
    try {
      downloadBlobFile(filename, blob)
    } catch {
      // ダウンロードの失敗で再生状態の復帰を妨げない。
    }
  }

  /**
   * 一括作成した GIF 群を書き出す (Issue #346 計画追加)。全 File を
   * 1 回の共有に渡し、未対応 / それ以外の失敗では ZIP 1 ファイル
   * (無圧縮 STORE、`amanuma-highlights.zip`) のダウンロードへ
   * フォールバックする。ユーザーのキャンセルでは何もしない。
   */
  private async deliverClipBatch(
    files: { highlight: ReplayHighlight; blob: Blob }[],
    extension: string,
    allowShare: boolean
  ): Promise<void> {
    if (files.length === 0) return
    // 世代が進んでいる場合は単発と同じくシェアシートを出さず、
    // ZIP ダウンロードに落とす (レビュー N3)。
    if (allowShare) {
      const fileObjs = files.map(
        ({ highlight, blob }) =>
          new File([blob], clipFilename(highlight, extension), {
            type: 'image/gif',
          })
      )
      const outcome = await shareFiles(fileObjs)
      if (outcome !== 'unsupported' && outcome !== 'failed') return
    }
    try {
      const entries: { name: string; data: Uint8Array }[] = []
      for (const { highlight, blob } of files) {
        entries.push({
          name: clipFilename(highlight, extension),
          data: new Uint8Array(await blob.arrayBuffer()),
        })
      }
      const zip = createStoreZip(entries)
      downloadBlobFile(
        'amanuma-highlights.zip',
        new Blob([zip.buffer as ArrayBuffer], { type: 'application/zip' })
      )
    } catch {
      // ZIP 化・ダウンロードの失敗で再生状態の復帰を妨げない。
    }
  }

  /** 録画を止めて書き出し、ハイライトのステップへ戻す。 */
  private async finishClipRecording(): Promise<void> {
    const clip = this.recordingClip
    const recorder = this.opts.clipRecorder
    if (clip === null || !recorder) return
    const generation = this.recordingGeneration
    // 一括文脈は stop() を await する前に退避し、以降の分岐・完遂は
    // 退避した batch を正として進める。待ち中に setReplay されると
    // this.clipBatch は null になる (新しいリプレイは一括状態を
    // 持たない、setReplay 参照) が、この終了処理が完遂すべき
    // 旧 batch は退避分に残っているため、世代チェックと合わせて
    // stale 一括分岐 (ZIP で完遂) へ到達できる。フィールド側の
    // 後片付けは、まだ自分の退避分を指しているときだけ行う
    // (待ち中に始まった新しい一括の状態を消さないため)。
    const batch = this.clipBatch
    // 再入防止: 先に録画状態を落としてから非同期の停止を待つ。
    this.recordingClip = null
    this.highlightButton.text.text = t('replayHighlights')
    let blob: Blob | null = null
    try {
      blob = await recorder.stop()
    } catch {
      blob = null
    }
    if (batch !== null) {
      batch.done++
      if (blob !== null) batch.files.push({ highlight: clip.highlight, blob })
      // 停止待ちの間に setReplay で世代が進んでいたら、一括作成は
      // 破棄済みセッションのものである: 続きは作らず、状態にも
      // 触れない。作成済み分はシェアシートを出さず ZIP
      // ダウンロードに落として完遂する (レビュー N3)。
      if (generation !== this.recordingGeneration) {
        if (this.clipBatch === batch) this.clipBatch = null
        await this.deliverClipBatch(batch.files, recorder.extension, false)
        return
      }
      const next = batch.queue.shift()
      if (next !== undefined) {
        this.beginClip(next, batch)
        return
      }
      if (this.clipBatch === batch) this.clipBatch = null
      await this.deliverClipBatch(batch.files, recorder.extension, true)
      if (generation !== this.recordingGeneration) return
      if (this.steps.length > 0) {
        this.stepIndex = Math.min(
          clip.highlight.stepIndex,
          this.steps.length - 1
        )
      }
      this.setPaused(true)
      this.showStep()
      return
    }
    if (blob !== null) {
      await this.deliverClip(
        clip.highlight,
        blob,
        recorder.extension,
        generation === this.recordingGeneration
      )
    }
    // 停止待ちの間に setReplay (または新しい録画の開始) で世代が
    // 進んでいたら、この終了処理は破棄済みセッションのものである:
    // 新しいリプレイの stepIndex・ポーズ (行ラベル含む) には触れない。
    // 書き出し自体は従来どおり行う。
    if (generation !== this.recordingGeneration) return
    if (this.steps.length > 0) {
      this.stepIndex = Math.min(clip.highlight.stepIndex, this.steps.length - 1)
    }
    this.setPaused(true)
    this.showStep()
  }

  private showStep(): void {
    const states = this.steps[this.stepIndex]
    if (!states) return
    for (let p = 0; p < this.boards.length; p++) {
      this.boards[p].showReplayState(states[p])
    }
    // ニキシー表示器へ現在のステップを反映する (Issue #228 追加指示):
    // 手数は現在のステップ番号 (0 = 初期局面)、総手数を上限として
    // 渡すため、問題の手数上限つき棋譜ではライブと同じ N/M 形式に
    // なる。スコア・経過時間・コンボは凍結局面の値をそのまま出す。
    // 補助行 (Issue #298、#42 のフォローアップ): ライブ
    // (GameScene.refreshScoreDisplay / BattleScene.remainingTargetsFor)
    // と同一の配線で、連鎖段数と残ターゲット数も凍結局面から渡す。
    // 連鎖段数は state.chainCount (simulateKifu の再計算でも
    // ChainRunner が書き込む単一の真実)、残ターゲット数はその
    // ステップの盤面を数えた countSevens で、どちらもスナップ
    // ショットが保持する実値である。対戦はプレイヤー別ユニット
    // (mode 'score') へ個別に渡り、共有の経過時間ユニット
    // (mode 'time') は補助行を持たないため対象外 (ライブと同じ)。
    // 既知のギャップ: 棋譜レコードは問題目標 (goal type) を保持
    // していないため、ゲートには null を渡す。つまりリプレイの
    // 出し分けはスナップショットの mode だけで決まり、QUOTA が
    // 出るのは isTimeAttack(state) のときだけである。問題の mode
    // と goal は独立なため、goal を渡すライブとは食い違いが両方向
    // にある: (a) timeAttack モードの make777 / scoreWithinMoves
    // 問題ではライブが出さない QUOTA がリプレイでは出る
    // (scoreAttack モードではライブ・リプレイとも出ない)。
    // (b) scoreAttack モードの clearTargets 問題ではライブが出す
    // QUOTA がリプレイでは出ない。いずれも残数そのものは盤面
    // から数えた実数で、捏造ではない。根本対応は棋譜形式への
    // 目標記録の追加で、本配線のスコープ外として Issue #298 に
    // 記録した。
    const total = this.steps.length - 1
    const limit = total > 0 ? total : undefined
    const feed = (display: NixieScoreDisplay | null, state?: GameState) => {
      if (!display || !state) return
      display.setScore(state.score)
      display.setElapsedMs(state.elapsedMs ?? 0)
      display.setMoves(this.stepIndex, limit)
      display.setChainCount(state.chainCount)
      display.setRemainingTargets(
        hasRemainingTargets(isTimeAttack(state), null)
          ? countSevens(state)
          : null
      )
    }
    if (this.singleDisplay) {
      feed(this.singleDisplay, states[0])
    } else {
      feed(this.p1Display, states[0])
      feed(this.p2Display, states[1])
      if (this.timeDisplay) {
        this.timeDisplay.setElapsedMs(
          Math.max(states[0]?.elapsedMs ?? 0, states[1]?.elapsedMs ?? 0)
        )
      }
    }
  }

  override destroy(options?: Parameters<Container['destroy']>[0]): void {
    // destroy はシーンの最終離脱 (Issue #352)。他の離脱経路
    // (「もどる」の handleExit / setReplay 差し替え) と同じく、
    // エンコード中なら破棄停止し、保持中の動画も捨ててから畳む
    // (#345 の「離脱時に停止して保存」は廃止した: 動画はリプレイを
    // 開いている間だけの保持で、保存 / 共有は ready 状態の動画行
    // から利用者が明示的に行う)。
    this.discardVideo()
    this.unsubVideoEnded?.()
    this.unsubVideoError?.()
    this.unsubLanguage()
    super.destroy(options ?? { children: true })
  }
}
