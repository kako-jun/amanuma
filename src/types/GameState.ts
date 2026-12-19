/**
 * GameState 型定義。
 *
 * 任意の盤面状態を `GameScene.initWithState(state)` に渡して起動できる前提で
 * 設計している (デバッグ・テスト容易化のため)。
 *
 * GameScene は state を参照保持する。呼び出し側は state を immutable に扱うこと
 * (= 一度 initWithState に渡したオブジェクトを外部から書き換えない)。
 */

export type BlockValue = 1 | 2 | 3 | 4 | 5 | 6 | 7

/** 盤面の各セル。null = 空、1〜7 = ブロック値 */
export type BoardCell = BlockValue | null

/**
 * ピースを構成する 1 セル (Issue #110)。
 *
 * ピースは「アンカーセル + 相対オフセットを持つセル集合」として表す。
 * 各セルは固有の値を持ち、固定後は通常の盤面セルになる。
 */
export interface PieceCell {
  /** このセルの値 (出現分布は `generateBlockValue` と同一)。 */
  value: BlockValue
  /** アンカー列からの相対オフセット (整数)。 */
  dCol: number
  /** アンカー行からの相対オフセット (整数)。 */
  dRow: number
}

/** ピースの形状種別 (Issue #110)。 */
export type PieceShape = 'single' | 'domino' | 'l' | 'j' | 'straight'

/**
 * Next キューに積まれるピース (Issue #110)。
 *
 * 形状と各セルの値・オフセットを持つプレーンなデータ。スポーン時に
 * `cells` がそのまま落下ピースのセル集合になる。
 */
export interface QueuedPiece {
  shape: PieceShape
  /** セル集合。アンカーセル (dCol = 0, dRow = 0) を必ず 1 つ含む。 */
  cells: PieceCell[]
}

/**
 * 落下中のブロック (ピース)。
 *
 * 水中物理 (Issue #16) で `row` が浮力により浮動小数で揺れる想定のため、
 * `row` は number、`col` は整数 (0..cols-1) で保持する。`col` / `row` /
 * `velocity` はアンカーセルのもので、ピース全体は `cells` のオフセットで
 * 表す (Issue #110)。
 */
export interface FallingBlock {
  /** アンカーセルの値 (`cells` のアンカーセルと同値に保つ)。 */
  value: BlockValue
  /** 列インデックス (整数、0..cols-1) */
  col: number
  /** 行位置 (浮動小数、SPAWN_ROW (-2) ..rows-1、0 が最上段。-2 はビーカー上空のスポーン位置 (底面と水面の間隔がちょうど 1 セル), Issue #68 / #75。-1 ははみ出しブロックが乗る行相当) */
  row: number
  /**
   * 縦方向の速度。水中減衰振動用、初期 0。
   * 単位は row/s (= 1 秒あたりの行進行量、Issue #16 にて確定済み)。
   */
  velocity: number
  /**
   * セル集合 (Issue #110)。スポーン経路は必ずセットする。
   * 任意局面の直接構築 (テスト・デバッグ) で欠けている場合は
   * `fallingCells()` (`src/game/piece.ts`) がアンカーセルのみの
   * 1 セルピースとして解釈する。
   */
  cells?: PieceCell[]
}

/**
 * ゲーム状態。
 * - `playing` ↔ `paused` の双方向遷移を想定
 * - `cleared` / `gameover` は終端状態 (再遊技時は新規 state を作る)
 *
 * 注 (Issue #83 / #148): スコアアタックでは `cleared` へは遷移しない
 * (合計 7 の消去は得点のみで、終了条件は水面ルールの gameover のみ)。
 * `cleared` はタイムアタック (= お題ゲーム、Issue #148) で盤面の 7 を
 * すべて消したときの終端状態として使う。
 */
export type GameStatus = 'playing' | 'paused' | 'cleared' | 'gameover'

/**
 * ゲームモード (Issue #108 で導入、Issue #148 で 2 値に整理)。
 * 直交する 3 軸のうちの 1 つ: モード / シングル・対戦 / 難易度は
 * 互いに独立に選べる。
 *
 * - `timeAttack`: タイムアタック = お題のゲームそのもの。最初から
 *   積まれているお題 (目標の 7) をすべて消してクリアする速さを競う。
 *   シングルはクリアまでの経過時間が結果、対戦は先にクリアした側の
 *   勝ち。トップアウトすれば gameover (対戦は負け)。
 * - `scoreAttack`: スコアアタック。エンドレス (ターゲットは存在しない)、
 *   水面ルールでトップアウトするまでスコアを競う。対戦も従来通り
 *   先にトップアウトした側の負け (スコア比較はしない — 既存の対戦
 *   勝敗形式との一貫性を優先した判断、docs/rules.md 参照)。
 *
 * Issue #148 以前は独立モードだった `'puzzle'` は廃止した。旧セーブの
 * `'puzzle'` は codec の読み込み時に `timeAttack` へ移行する
 * (`gameStateCodec` 参照)。
 */
export type GameMode = 'timeAttack' | 'scoreAttack'

/**
 * 難易度 (Issue #108)。お題の難易度分類 (Issue #53 の
 * `PuzzleDifficulty` と同じ値域) をラン設定として保持するための型。
 * 開始盤面はこの難易度に分類されたお題プールから選ぶ。
 */
export type GameDifficulty = 'easy' | 'normal' | 'hard'

/**
 * はみ出しセル 1 個 (Issue #71 の `OverflowBlock` を Issue #110 で一般化)。
 *
 * 満杯列 (最上段 row 0 が占有) の上に着地したセルは盤面に入らず、
 * 水面より上 (row <= -1) に乗ったまま連鎖判定に参加する。盤面配列には
 * 入れないため、専用フィールドで保持する。多セルピースの固定では複数
 * セルが同時にはみ出しうる (同列に複数もありうる) ため、リストで保持し、
 * 各セルが自分の列と行を持つ。連鎖で自列の下が消えれば重力で盤面内へ
 * 沈み、連鎖解決後も残っていれば gameover になる (水面ルール)。
 */
export interface OverflowCell {
  value: BlockValue
  /** 列インデックス (整数、0..cols-1) */
  col: number
  /** 行位置 (整数、-1 以下。-1 が水面のすぐ上)。 */
  row: number
  /**
   * お邪魔由来マーク (Issue #159)。true のとき、このはみ出しセルは
   * お邪魔ブロック由来であり灰色で描く。盤面セル側のマークは
   * `GameState.garbageCells` が担う (設計はそちらの JSDoc 参照)。
   * 無い / false は通常セル (後方互換: 旧セーブには存在しない)。
   */
  garbage?: boolean
}

/**
 * シングル/対戦双方で1プレイヤー分の状態を表す。
 *
 * `board[row][col]` のインデックス順。`row=0` が最上段。
 */
export interface GameState {
  cols: number
  rows: number
  board: BoardCell[][]
  fallingBlock: FallingBlock | null
  /**
   * はみ出しセル (Issue #71 / #110)。盤面に入らず水面より上に乗った
   * セルのリスト。無い場合は undefined / 空配列 (生成元が常にセットする
   * わけではないため optional とし、参照側は `?? []` で正規化する)。
   */
  overflowCells?: OverflowCell[]
  /**
   * 保留中 (待機中) のお邪魔の値の並び (Issue #83 / #145)。受け取り順。
   *
   * 対戦で相手から受け取ったがまだ盤面へ落ちていないお邪魔。表示上は
   * 水面のすぐ上 (row -1) に受け取り順で左から並び、列数を超えた分は
   * 1 段ずつ上へ折り返す (BoardRenderer の描画規則)。盤面セルではない
   * ため着地・連鎖・水面の各判定には関与しないが、**回転の検証だけは**
   * 例外で、この並びが占める位置 (row -1 の段、折り返し含む) と重なる
   * 回転を不可とする (Issue #145)。
   *
   * 保持の設計 (Issue #145): 運用上のキューは PlayerBoard が保持するが、
   * 本フィールドがモデル側の単一の参照元であり、純粋関数
   * (`rotateFallingBlock` / `pendingGarbageOf`, src/game/piece.ts) は
   * ここだけを読む。PlayerBoard は `garbageReceived` / settle /
   * `initWithState` / 毎フレームの表示同期と同じタイミングで本フィールドへ
   * 合算キューを書き戻すため、描画 (BoardRenderer への同期) と検証が
   * 同じ並びを見る。値だけのプレーンな配列なので GameState の直列化
   * 可能性は保たれ、codec は任意項目として検証・復元する。無い場合は
   * 「保留お邪魔なし」 (シングル等、従来通り)。空のときは PlayerBoard は
   * フィールド自体を持たせない (overflowCells と同じ往復同一性の慣例)。
   */
  pendingGarbage?: BlockValue[]
  /**
   * お邪魔由来マーク (Issue #159)。
   *
   * 設計: 盤面 (`board`) は値しか保持しないため、「このセルはお邪魔
   * ブロック由来か」を値と並行する同寸法の boolean グリッドで保持する。
   * `garbageCells[row][col] === true` の盤面セルは、値によらず灰色で
   * 描画される (お邪魔は値 1..6 を持ち、合計 7 の消去には通常通り
   * 参加する — 色だけが変わる)。はみ出しセル側のマークは
   * `OverflowCell.garbage` が担う (はみ出しは盤面配列の外にあるため)。
   *
   * - マークはセルと一緒に動く: `src/game/board.ts` の全てのセル移動
   *   経路 (applyGravity / applyGravityStep / applyLockedCellsGravityStep)
   *   が値とマークを対で運び、消去 (clearCells) で値と一緒に消える。
   * - お邪魔が盤面へ着地した時点 (PlayerBoard の dropPendingGarbage)
   *   でのみ立てられる。プレイヤー自身のピースとお題の初期ブロックは
   *   絶対にマークされない。
   * - 任意項目: 無い場合は「マーク無し = 全て通常色」として扱う
   *   (Issue #159 以前のセーブとの後方互換。codec は旧形式を
   *   マーク無しとして復元する)。プリミティブ (boolean) のみで
   *   保持するため GameState の直列化可能性は保たれる。
   */
  garbageCells?: boolean[][]
  /**
   * Next キュー (Issue #68 / #110)。常に `NEXT_QUEUE_LENGTH` (= 2) 個を保持する:
   * `[0]` = 次に落ちるピース、`[1]` = その次のピース。スポーンで 1 つ進み、
   * 末尾は `spawnNextBlock` が補充する。
   */
  nextBlocks: QueuedPiece[]
  score: number
  chainCount: number
  status: GameStatus
  /**
   * ゲームモード (Issue #108 / #148)。任意項目: 無い場合は
   * `'timeAttack'` として扱う (Issue #108 以前の state / セーブとの
   * 後方互換。純粋関数 `gameModeOf` が正規化する)。プリミティブのみで保持するため
   * GameState の直列化可能性は保たれる (codec は任意項目として検証する)。
   */
  mode?: GameMode
  /**
   * 難易度 (Issue #108)。任意項目: 無い場合は `'easy'` として扱う
   * (`gameDifficultyOf` が正規化)。モードとは直交し、開始盤面プールの
   * 選択と落下速度 (空中フェーズ / 水中抵抗、Issue #362) に効く。
   * 落下速度の導出では未指定は `'normal'` として扱う (各導出関数の
   * コメント参照)。
   */
  difficulty?: GameDifficulty
  /**
   * プレイ経過時間 [ms] (Issue #108)。タイムアタックの結果。
   * `status === 'playing'` の間だけ PlayerBoard が加算し、ポーズ中・
   * 終端後は止まる。任意項目: 無い場合は 0 として扱う。
   */
  elapsedMs?: number
  /**
   * 使用手数 (Issue #176)。1 手 = 1 ピースのロック (その手から始まる
   * 連鎖全体を含む、Issue #166 / #169 と同じ定義)。実際に固定できた
   * ロックのたびに PlayerBoard が加算する (ロック no-op は数えない)。
   * スコア・経過時間と並ぶランの記録であり、ニキシー管表示器の手数表示と
   * リザルト表示は本フィールド (PlayerBoard.getMovesUsed 経由) を読む。
   * 任意項目: 無い場合は 0 として扱う (Issue #176 以前の state / セーブ
   * との後方互換)。プリミティブのみで保持するため直列化可能性は保たれ、
   * codec は任意項目として検証・復元する (復元したランは保存時点の
   * 手数から表示が続く)。
   */
  moves?: number
  /**
   * 最後に 7 が出てから消したブロック数 (Issue #360)。7 の干ばつ防止の
   * カウンタで、連鎖シーケンスが完了するたびにその手の消去総数
   * (`ChainResult.totalClears`) が加算され、配布列へ新たに生成された
   * ピースが 7 のセルを含めば 0 にリセットされる。次のピース生成時の
   * 7 の確率は本カウンタだけから純粋関数 `sevenProbabilityForClears`
   * (`src/game/randomBlocks.ts`) で決まる。任意項目: 無い場合は 0
   * として扱う (Issue #360 以前の state / セーブとの後方互換)。
   * プリミティブのみで保持するため直列化可能性は保たれ、codec は
   * 任意項目として検証・復元する。
   */
  clearsSinceSeven?: number
  /**
   * シード付き開始のシード (Issue #169)。シード付きゲーム / 問題でのみ
   * セットされるプリミティブで、プレイ中のシード表示・コピーに使う。
   * 通常開始では undefined (従来通り Math.random)。セーブ codec は
   * 本フィールドを往復させない (復元したランはシード表示なしで再開する)。
   */
  seed?: string
}

export const DEFAULT_COLS = 5
export const DEFAULT_ROWS = 10

/** 空の盤面を生成 (board[row][col] = null) */
export function createEmptyBoard(
  rows: number = DEFAULT_ROWS,
  cols: number = DEFAULT_COLS
): BoardCell[][] {
  const board: BoardCell[][] = []
  for (let r = 0; r < rows; r++) {
    const row: BoardCell[] = []
    for (let c = 0; c < cols; c++) {
      row.push(null)
    }
    board.push(row)
  }
  return board
}

/**
 * デフォルトの初期 GameState (テスト・デバッグ用)。
 * 空盤面 + fallingBlock=null + nextBlocks=[1, 2] + score=0 + chainCount=0 + status='playing'。
 * 実際のお題データ読込は Issue #14 で別途実装する。
 */
export function createInitialGameState(): GameState {
  return {
    cols: DEFAULT_COLS,
    rows: DEFAULT_ROWS,
    board: createEmptyBoard(),
    fallingBlock: null,
    nextBlocks: [
      { shape: 'single', cells: [{ value: 1, dCol: 0, dRow: 0 }] },
      { shape: 'single', cells: [{ value: 2, dCol: 0, dRow: 0 }] },
    ],
    score: 0,
    chainCount: 0,
    status: 'playing',
    mode: 'timeAttack',
    difficulty: 'easy',
    elapsedMs: 0,
    moves: 0,
  }
}
