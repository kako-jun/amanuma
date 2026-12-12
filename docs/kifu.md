# 棋譜 (kifu) 仕様 — Issue #168

対戦 1 回分を「後から再生・検証できる記録」として残すための形式と、
記録・再生の設計を定める。正典は YAML、本書はその仕様書である。

棋譜はセーブ/継続用の codec (`src/persistence/gameStateCodec.ts`) とは
別形式である。codec が「再開用の局面スナップショット」なのに対し、
棋譜は「初期局面 + 全着手の時系列」であり、共有・検証・再生を目的とする。

## 形式 v1 (YAML)

```yaml
format: amanuma-kifu
version: 1
playedAt: '2026-12-12T01:30:00.000Z' # ISO 8601。情報用途のみ (再生には使わない)
mode: puzzle | timeAttack | scoreAttack
difficulty: easy | normal | hard
versus: true | false
cols: 5 # 盤面の論理寸法 (はみ出し行を含まない)
rows: 10
initialBoards: # プレイヤーごと (シングル 1 / 対戦 2)
  - player: 0
    board:
      - '.....'
      - '34...'
pieces: # プレイヤーごとに配られたピース (スポーン順)
  - player: 0
    list:
      - shape: single
        cells: [[3, 0, 0]]
      - shape: domino
        cells: [[6, 0, 0], [1, 1, 0]]
moves:
  - player: 0 # 着手したプレイヤー (0 始まり)
    piece: 0 # そのプレイヤーの pieces へのインデックス
    col: 2 # ロック時のアンカー列
    cells: [[6, 0, 0], [1, 1, 0]] # ロック時の最終セル配置 [値, dCol, dRow]
    cleared: 3 # その手の連鎖全体で消えたセル総数
    chains: 2 # その手で到達した最大連鎖段数
    score: 240 # その手のスコア加点
    garbageSent: 1 # 対戦: 相手へ送ったお邪魔数
    garbageDropped: [4, 2] # 対戦: 自分の盤面へ落ちたお邪魔の値
result:
  kind: gameover | win | lose | timeAttack
  winner: 0 | 1 | null
  scores: [1230] # プレイヤーごとの最終スコア
  elapsedMs: 45230
finalBoards: # initialBoards と同じ形式
  - player: 0
    board:
      - '.....'
```

設計判断:

- **配られたピースは実物で記録する。** Issue #147 のシード付き共通
  シーケンスは未実装のため、シードには依存せず、実際に配られた
  ピース (形状 + 全セルの値・オフセット) をスポーン順に記録する。
- **盤面エンコーディング** はお題定義 (`src/types/Puzzle.ts`) と同じ:
  `.` = 空、`1`〜`7` = 値、0 行目 = 最上段。はみ出しセル (盤面より上)
  がある場合は、その段数ぶんの行を盤面行の上に前置する
  (先頭行が最も上の はみ出し行)。はみ出しが無ければ行数は `rows` と一致する。
- **セルの表現** は `[値, dCol, dRow]` タプル。着手の `cells` は
  ロック時の最終配置 (回転後の向きを含む) であり、再生はこれを
  そのまま固定するため、途中操作 (移動・回転の過程) は記録しない。
- **結果の規約** (1 つに固定する):
  - シングル: `kind` は `gameover` (水面ルール) か `timeAttack`
    (777 達成)。`winner` は null、`scores` は 1 要素。
  - 対戦: `kind` は決まり方を表す — `win` = 相手のトップアウトによる
    決着、`timeAttack` = 777 先着達成。勝者は常に `winner` (0 / 1) が
    持ち、`kind` 自体は記録者視点の勝敗を表さない (`lose` は将来の
    観戦者視点形式用に予約し、現行の記録では出力しない)。
  - 対戦の `elapsedMs` は両盤面の `elapsedMs` の最大値。
- **着手の順序**: `moves` は「手が確定した順」。対戦では両プレイヤーの
  盤面は互いに独立に進むため (干渉は `garbageSent` / `garbageDropped`
  の値として各手に閉じて記録される)、再生は記録順の適用で最終盤面を
  再現できる。プレイヤー内での着手順は常に実プレイ順である。
- **お邪魔の集計**: `garbageSent` は実プレイの送信規則
  (消去ステップごとに `floor(消去数 / 3)`) で実際に送られた個数。
  `garbageDropped` はその手のターン境界で自分の盤面に実際に落ちた
  (盤内に入った) 値だけを含み、入らなかった分は含まない
  (次手以降の落下でその手に記録される)。
- **chains の定義**: 1 手には通常連鎖とお邪魔由来連鎖の 2 つの
  シーケンスが含まれうるため、`chains` は両者を通じた最大連鎖段数、
  `cleared` / `score` は両者の合計とする。

## YAML サブセット

依存追加を避けるため、`src/kifu/yaml.ts` にエミッタ/パーサを手実装する。
扱うのは次の最小サブセットのみ:

- ブロックマップ (`key: value` / `key:` + インデントブロック)
- ブロックリスト (`- value` / `- key: value`)
- インライン配列 (`[1, 2]` / `[[1, 0, 0]]` / `[]`)
- スカラー: 整数 / `true` / `false` / `null` / ダブルクォート文字列 /
  素の文字列 (英数字と `_-.`)

アンカー・フロー マップ・複数行文字列等は扱わない。パーサは構造・型・
バージョンを検証し、不正入力では `KifuParseError` を throw する
(部分受理・ハングはしない)。`record → YAML → parse → record` の
往復同一性はテストで固定している。

## Markdown 形式

`renderKifuMarkdown(record)` が出す人間可読版: 見出し (日時・モード・
難易度・対戦種別・結果・スコア・経過時間)、初期盤面、着手一覧
(1 手 1 行: 手番、対戦ではプレイヤー、ピース形状と値、列、消去・連鎖・
加点、お邪魔の送受)、最終盤面。再生には使わない。

ファイル名はどちらも `amanuma-kifu-YYYYMMDD-HHmm.<ext>`
(`playedAt` 由来、ext は `yaml` / `md`)。

## 記録 (recording)

`KifuRecorder` (`src/kifu/recorder.ts`) が観測イベントを集める。
配線は観測専用で、ゲームの挙動・タイミング・乱数消費には影響しない
(お邪魔の値はゲームが既に決めたものを読むだけであり、再抽選しない)。

観測フックは `PlayerBoardCallbacks` に 3 つ追加した:

- `onPieceLocked(cells, anchorCol)`: 通常着地 (ロックディレイ満了) と
  ハードドロップの両ロック経路から、固定できた場合にだけ連鎖開始前に
  1 回発火する。最終セル配置はロック前の落下ブロックと固定セル一覧
  からアンカー相対で復元する。
- `onPieceSpawned(piece)`: 初期ピースと次ピースのスポーンで発火する。
  スポーンは「前の手の連鎖・お邪魔落下が全て終わった」境界なので、
  観測側 (GameScene / VersusScene) はこの発火で前の手を現在スコアで
  確定してから新しいピースを記録する。
- `onGarbageDropped(values)`: ターン境界のお邪魔配置で、盤内に入った
  値だけが発火する。

連鎖の消去は既存の `onChain` をそのまま使う。お邪魔送信量は
VersusScene の `transferGarbage` が実際に消費・転送した個数を観測する。
レコーダは `GameScene.initWithState` / `VersusScene.initWithStates` で
開始し、結果確定時に `finishKifu()` で確定する (main.ts の
showResult 経路)。

## 再生 (replay)

`simulateKifu(record)` (`src/kifu/replay.ts`) は実プレイと同じ純粋関数の
列で再シミュレーションする:

1. 初期盤面から GameState を再構築する。
2. 着手ごとに、記録された最終セル配置のピースを記録のアンカー列に
   スポーンさせ、`findLandingRow` → `lockFallingBlock` →
   `settleAfterLock` (Issue #143) → `runChain` の順に適用する
   (PlayerBoard のロックパスと同一順序)。待機時間はすべて 0。
3. その手の `garbageDropped` を共有の純粋関数 `dropGarbageValues`
   (`src/game/garbage.ts`、PlayerBoard から抽出) で落とし、
   実プレイの settle と同じく「配置 → 連鎖 → 未配置分の再配置」を
   有界回数繰り返す。
4. 着手ごとに全プレイヤーの局面スナップショット (ディープコピー) を残す。

`verifyKifu(record)` は再計算した各着手の結果 (cleared / chains /
score / garbageSent)・最終盤面・最終スコアを記録と照合し、不一致を
列挙する。

## 再生画面 (playback)

リザルト画面の「リプレイ」行から遷移する読み取り専用ビュー
(`ReplayScene`)。スナップショット列を `BoardRenderer` で表示し、
`REPLAY_STEP_INTERVAL_MS` (800ms) ごとの自動送りと、←/→ キー
(または confirm) でのステップ移動、Esc / 「タイトルへ」で終了できる。
ライブのゲームへの入力転送は一切行わない。

リザルト画面の棋譜行 (「棋譜 (YAML)」「棋譜 (Markdown)」「リプレイ」)
は、棋譜が確定した結果でのみ表示される素のテキスト行で、
キーボード 1 / 2 / 3 でも発火する。
