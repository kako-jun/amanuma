# amanuma - 技術アーキテクチャ

> ⚠️ Issue #11 (Phaser → PixiJS 移植) 完了時点の構成。
> ゲームデザインは Issue #10 で「水中落ち物パズル / お題型」への刷新が決まり、
> Phase 3 で刷新済み (お題は初期盤面として残る)。さらに Issue #83 で進行は
> スコア制に是正された (「お題型クリア」終了は撤去、終了条件は水面ルールのみ)。
> シーン・ロジック構造は後続 Issue (#13〜#21) で再構築される。
> Issue #14 でお題データ構造とローダーを追加した。
> Issue #15 で `BoardRenderer` によるボード・ブロック描画を追加した。
> Issue #16 で水中物理 (`UnderwaterPhysics`) を追加した。
> Issue #18 で消去・連鎖ロジック (`src/game/`) と Vitest を追加した。
> Issue #20 でキーボード・タッチ入力 (`src/input/`) と一時停止・リスタートを追加した。
> Issue #17 で着水エフェクト (`src/scenes/effects/`) を追加した。
> Issue #21 で `SceneManager` + `TitleScene` / `BattleScene` / `ResultScene` / `PlayerBoard` を追加した (当初は誌面パン&ズーム演出付き。遷移アニメーションは kako の指示で後に撤去し、現在は即時切り替え)。
> Issue #31 で `BeakerFrame` を追加し、盤面をビーカー型ガラス容器のシルエットで囲み、斜光ライティング (上面ハイライト・下面影・水面の光の筋) を導入した。
> Issue #56 で `src/persistence/` (GameState シリアライズ/復元 codec + localStorage/URL アダプタ) を追加し、URL クエリ `?state=` とセーブデータからの任意局面復元・タブ非表示時の自動セーブを導入した。復元・自動セーブの対象は再開可能な status (`playing` / `paused`) のみで、終端状態 (`cleared` / `gameover`) は純粋述語 `isResumableStatus` / `pickResumableState` で弾く (復元すると操作不能に固まるため)。URL `?state=` 由来の候補を採用した後は `history.replaceState` で param を除去し、以降は localStorage を正本にする (採用時の扱いは Issue #133 でも維持。下記参照)。
> Issue #133 で起動時の自動復元を廃止した: 起動・リロードは復元候補の有無にかかわらず必ずタイトル画面に着地し、候補は自動開始せずタイトル画面の「つづきから」候補として保持するだけにした。起動プランの決定は純粋関数 `planBootRestore` (`src/persistence/bootPlan.ts`) が担い、再開は「つづきから」の明示的な選択時に既存の `startSingle(state)` 経路でのみ行う。詳細は下記「起動プランと『つづきから』(Issue #133)」参照。
> Issue #109 でスコア表示を右上の plain text (Inter) から生成アートワークのニキシー管表示 (`src/scenes/NixieScoreDisplay.ts`) へ置き換え、バトルにも表示した。表示の純粋ロジックは `src/game/scoreDisplay.ts`、読み込みは `src/assets/nixie.ts` (プレート / エフェクトと同じ装飾レイヤー契約)。詳細は下記「スコア表示 (Issue #109)」参照。
> Issue #148 でゲームモードを 3 種から 2 種 (タイムアタック / スコアアタック) に整理した: タイムアタックはお題のゲームそのものになり、旧「お題」モードと「777 成立でラン終了」は廃止した。詳細は下記「ゲームモード (Issue #108 / #148)」参照。
> Issue #168 で棋譜 (バトル 1 回分の記録・共有・再生) を追加した: 純粋モジュール群 `src/kifu/` (形式 v1、YAML 正典) が記録・直列化・再シミュレーションを担い、記録は `PlayerBoard` の観測コールバック経由でゲーム挙動に影響せずに行う。お邪魔配置は純粋関数 `dropGarbageValues` (`src/game/garbage.ts`) へ抽出して実プレイと再生で共有し、再生画面は `ReplayScene` を `SceneManager` のシーンとして追加した。詳細は下記「棋譜 (Issue #168)」と形式仕様 `docs/kifu.md` 参照。
> Issue #169 でシード付き決定的開始と問題 (詰め問題) を追加した: シード PRNG (`src/game/seededRng.ts`)、問題形式・目標評価・棋譜互換レコード (`src/types/Problem.ts` / `src/game/problem.ts`)、共有リンク (`src/game/problemUrl.ts`)、問題パネル (`src/lib/problemPanel.ts`)。詳細は下記「問題とシード付き開始 (Issue #169)」参照。
> Issue #176 でニキシー管表示器に手数メーターを追加した: 手数は `PlayerBoard.movesUsed` を単一の真実とし、`GameState.moves` (任意項目) として codec を往復する。詳細は下記「スコア表示 (Issue #109)」参照。
> Issue #175 で問題ソルバー (`src/game/problemSolver.ts`) による解あり検証を追加した: 幅優先探索で実際に解いて模範解答を構成し、検証済み問題には問題形式の任意フィールド `verification` と問題パネルの「解あり検証済み」マーカーが付く。詳細は下記「解あり検証ソルバー (Issue #175)」参照。

## 技術スタック

- **言語**: TypeScript 5
- **ビルド**: Vite 6
- **ゲームエンジン**: PixiJS v8
- **スタイル**: vanilla CSS (`src/index.css`)

## ディレクトリ構造 (Phase 3 完成時点)

```
src/
├── main.ts                 # PIXI.Application ブートストラップ + SceneManager に全シーンを配置
├── index.css               # 最小リセット + body 背景 + canvas violet glow
├── vite-env.d.ts           # Vite クライアント型
├── constants/
│   └── colors.ts           # DESIGN.md 準拠 BLOCK_COLORS / UI_* + CELL_SIZE / BOARD_BORDER_WIDTH 等
├── types/
│   ├── GameState.ts        # GameState / BlockValue / FallingBlock 型 + ファクトリ
│   ├── Puzzle.ts           # PuzzleDefinition / PuzzleCollection / PuzzleLoadResult 型 + PuzzleDifficulty / PuzzleMode 型
│   └── Problem.ts          # ProblemDefinition / ProblemGoal / ProblemKifu 型 (Issue #169)
├── data/
│   ├── puzzles.json        # お題コレクション (9 件: tutorial-01〜03 + 難易度別 6 件、全件 difficulty / mode 分類つき)
│   └── loadPuzzle.ts       # listPuzzles / listPuzzlesByDifficulty / listPuzzlesByMode / getPuzzleById / buildGameStateFromPuzzle / PuzzleRotation
├── scenes/
│   ├── SceneManager.ts     # 巨大誌面 (world) と navigateTo() による即時シーン切り替え (Issue #21)
│   ├── PlayerBoard.ts      # 1 プレイヤー分の物理・連鎖・スポーン + レイアウト統括 (演出は BoardEffects に委譲, Issue #21/#57)
│   ├── GameScene.ts        # シングル用シーン (PlayerBoard を 1 個保持する薄いラッパ)
│   ├── NixieScoreDisplay.ts # ニキシー管スコア表示コンポーネント (合計点 / 差分 / 経過時間 / 手数、テクスチャ欠け時は Inter plain text へフォールバック, Issue #109 / #176)
│   ├── BattleScene.ts      # バトル用シーン (PlayerBoard を 2 個 + お邪魔送信 MVP, Issue #21)
│   ├── TitleScene.ts       # タイトル画面 (素のテキストメニュー 4 項目 + 条件付き「つづきから」行, Issue #21 / #85 / #133)
│   ├── ResultScene.ts      # リザルト表示 (cleared/gameover/win/lose 表示 + リプレイ再生行, Issue #21 / #168。棋譜行は Issue #343 で撤去。Issue #150 以降は独立画面ではなくゲーム画面上のオーバーレイとして表示)
│   ├── ReplayScene.ts      # 棋譜の再生画面 (読み取り専用、スナップショット列のステップ表示, Issue #168)
│   ├── resultOverlay.ts    # リザルトオーバーレイの純粋判定 (土台シーン / 盤面可視 / レイアウト基準シーン、暗転 alpha, Issue #150)
│   ├── OptionsScene.ts     # 設定画面 (サウンド：ON/OFF 切替 + 言語切替、タイトルから開く, Issue #85 / #183)
│   ├── HowToScene.ts       # あそびかた画面 (白線画 11 コマの図 + 背面ぼかしパネル + もどる、タイトルから開く, Issue #365)
│   ├── BackButton.ts       # 左上の「もどる」(素テキスト、ゲーム画面のみ表示, Issue #134)
│   ├── BoardRenderer.ts    # PIXI.Graphics でボード・ブロック描画 + 斜光ライティング + shake API
│   ├── NextPanel.ts        # Next 表示パネル (盤面右外に次の 2 つをラベルなしで縦 2 段表示, Issue #68 / #73)
│   └── effects/
│       ├── BoardEffects.ts         # 盤面演出の統括 (enterWater/land/clear イベント → 波紋・泡・水滴・シェイク発火, Issue #57/#68/#82)
│       ├── BeakerFrame.ts          # ビーカー (口広・底細台形) ガラス枠 + 水中青み overlay (Issue #31)
│       ├── BubbleParticleSystem.ts # 泡パーティクル (land/clear/ambient, スプライト化・水中専用は Issue #82, 元は #17/#19)
│       ├── SplashDropletSystem.ts  # 着水時の水滴しぶき (水面より上専用, Issue #82)
│       ├── CondensationSystem.ts   # ビーカー外側ガラスの結露 (前面ガラス中心・全面分布, Issue #82 第2期 / #94)
│       ├── MoonlightRays.ts        # 背景の月明かり光条 (別プロジェクトから移植, Issue #82 第2期)
│       ├── moonlightParams.ts      # 月明かりの出現パラメータ・姿勢計算 (純粋関数, 別プロジェクトから移植)
│       └── WaterSurface.ts         # 水面 sin 波 + 局所波紋 + 光の筋 (Issue #17/#31)
├── physics/
│   └── UnderwaterPhysics.ts # 水中物理ステップ関数 (重力 - 浮力 - 粘性減衰)
├── game/
│   ├── board.ts            # 着地計算 / ブロック固定 / 消去判定 / 重力 / 7 個数集計 / 横移動衝突判定
│   ├── ChainRunner.ts      # 着水後の消去・重力・再判定を Promise チェーンで実行 (onClear フック、加点式 scoreGainForClear の唯一の定義)
│   ├── garbage.ts          # お邪魔配置の純粋関数 dropGarbageValues / placeGarbageValueAtColumn (PlayerBoard から抽出、実プレイと棋譜再生で共有。配置時に Issue #159 のお邪魔由来マークも付ける, Issue #168)
│   ├── mode.ts             # ゲームモード/難易度の純粋ロジック: タイムアタックのクリア判定・経過時間・開始盤面選択 (Issue #108 / #148)
│   ├── scoreDisplay.ts     # ニキシー管表示の純粋ロジック (数字 / 経過時間の整形、差分の表示窓、ユニット寸法。scoreGainForClear を再エクスポート, Issue #109)
│   ├── randomBlocks.ts     # 1〜7 のブロック生成 (7 は 2%、1〜6 は残り 98% を等分)
│   ├── piece.ts            # ピースモデル (形・出現率・生成・回転・落下セル列挙) (Issue #110)
│   ├── lockDelay.ts        # ロックディレイの純粋関数群 (接地判定・タイマー進行・復元導出、LOCK_DELAY_MS) (Issue #141)
│   ├── rotationAnimation.ts # 回転アニメーションの描画専用補間計算 (回転検知・相対角・オフセット回転、ROTATION_ANIMATION_MS) (Issue #141)
│   ├── seededRng.ts        # シード付き PRNG (FNV-1a ハッシュ + mulberry32、整数演算のみ) (Issue #169)
│   ├── problem.ts          # 問題の純粋ロジック (シード盤面生成・配布列・目標評価・検証/直列化・棋譜互換レコード) (Issue #169)
│   ├── problemUrl.ts       # 問題リンク (共有 URL) の純粋ロジック (生成・パース) (Issue #169)
│   ├── problemSolver.ts    # 問題ソルバー: 幅優先探索で解ありを構成的に検証し模範解答を返す (Issue #175)
│   ├── gravityVisualTransfer.ts # 重力で沈む積みセルの描画補間引き継ぎマッチング (純粋関数、GRAVITY_VISUAL_TRANSFER_MAX_DROP_ROWS) (Issue #164)
│   ├── sharedSequence.ts   # バトル用の共有乱数列: シード付き PRNG + 消費者別カーソル (Issue #147)
│   └── spawn.ts            # スポーン処理の一本化 + Next キュー進行 + 着水判定 enteredWater (Issue #68)
├── input/                  # Issue #20
│   ├── KeyboardManager.ts  # キーマップ → KeyboardCommand へ変換、handler に通知
│   ├── TouchManager.ts     # PointerEvent → TouchCommand (コンテナ中心左右・列ストリップ上下のタップ分類・下ゾーン長押し・2 本指回転、バトルはテリトリー分割) 分類
│   └── constants.ts        # FAST_FALL_VELOCITY 等の入力解釈用定数
├── audio/                  # Issue #22
│   ├── SoundManager.ts     # WebAudio + HTMLAudioElement で SFX/BGM、ミュート永続化
│   ├── sampleBank.ts       # ファイル SFX の AudioBuffer キャッシュ + WebAudio 即時再生 (事前デコードで発音ラグを消す, Issue #313)
│   ├── sfxSynth.ts         # block-land / block-clear の WebAudio 合成 + block-splash のサンプル再生失敗時フォールバック合成 (パラメータ純粋関数 + 再生, Issue #106 / #131 / #165)
│   └── (MuteButton は Issue #134 で撤去。音の切替は設定画面と M キーのみ)
├── persistence/            # Issue #56
│   ├── gameStateCodec.ts   # GameState ⇄ 文字列 の純粋 codec (バージョンエンベロープ + 検証つき deserialize、DOM 非依存)
│   ├── resumeCodec.ts      # 全モード共通レジューム保存 (ResumeSave) の純粋 codec (形式 v1、Issue #372)
│   ├── bootPlan.ts         # 起動プランの純粋決定 (常時タイトル着地 + 「つづきから」候補, Issue #133 / #372)
│   └── saveStorage.ts      # localStorage 単一スロット (レジューム保存) + URL ?state= 読取 (codec を包む不純アダプタ)
├── kifu/                   # Issue #168 (棋譜。セーブ用 codec とは別形式、形式仕様は docs/kifu.md)
│   ├── types.ts            # KifuRecord 等の形式 v1 型 (format: amanuma-kifu, version: 1)
│   ├── boardCodec.ts       # 盤面 ⇄ 文字列行のエンコード/デコード + 局面再構築
│   ├── yaml.ts             # YAML 最小サブセットの手実装エミッタ/パーサ (不正入力は KifuParseError)
│   ├── recorder.ts         # KifuRecorder: 観測イベントを集めて KifuRecord を組み立てる
│   ├── replay.ts           # simulateKifu (実プレイと同じ純粋関数列で再計算) / verifyKifu (記録との照合)
│   └── download.ts         # downloadTextFile / kifuFilename (amanuma-kifu-YYYYMMDD-HHmm.yaml)
└── lib/
    └── problemPanel.ts     # 問題パネル (canvas 外の DOM オーバーレイ: 問題段での問題開始エディタ (フィールド ⇄ JSON の単一エディタ, Issue #267) / プレイ中のシード・リンクのコピー, Issue #187。共有リンクは Issue #169)
index.html                  # <div id="root"></div> に canvas をマウント (+ Inter Web フォント読込)
public/
└── sounds/                 # SFX 7 種 + BGM 4 種を投入する (README.md 参照)
```

## 起動シーケンス

`src/main.ts`:

1. `Application` を生成し `await app.init({...})` で初期化
   - `width: 800, height: 650` (DESIGN.md の Game Canvas 仕様)
   - `background: 0x0f0f1a` (DESIGN.md `bg` トークン)
   - `antialias: true`
   - `resolution: window.devicePixelRatio`, `autoDensity: true`
2. `app.canvas` を `#root` 要素へ append
3. マウント先が見つからない場合は Error を throw
4. `PuzzleRotation` を生成し、`current()` で取得したお題を `buildGameStateFromPuzzle()` で `GameState` に変換する
5. 成功なら変換結果の state、失敗なら `createInitialGameState()` (空盤面) にフォールバックし、エラーを `console.error` に出力
6. `GameScene` を生成し、その state を `initWithState` に流し込んで起動

`GameScene.initWithState(state)` は任意の `GameState` から起動できる設計 (デバッグ・テスト容易化のため、後続 Issue でテストや任意局面再現に使う)。

### 起動プランと「つづきから」(Issue #133)

Issue #56 では起動時に復元候補があれば即座にシングルプレイを復元起動していたが、Issue #133 で仕様を変更した。現行の起動フローは次の通り:

- **起動は必ずタイトル画面に着地する**: 起動・リロードのいずれでも、復元候補の有無にかかわらず自動ではゲームを開始しない (上の起動シーケンスの title スナップがそのまま初期画面になる)。
- **起動プランの決定は純粋関数 `planBootRestore(urlState, localSave)`** (`src/persistence/bootPlan.ts`、I/O なし) が担う。候補の読み取り (URL クエリ `?state=` / localStorage) は `main.ts` 側の薄いラッパ `resolveBootPlan()` が `saveStorage` 経由で行う。Issue #372 以降、ローカル候補は ResumeSave (終端棄却は resumeCodec 側で済んでいる) であり、URL 候補 (単一 GameState) が再開可能な場合に single 相当として包まれて優先される (再開可能な status は `playing` / `paused` のみ)。
- **候補は「つづきから」として保持するだけ**: 採用された候補は `main.ts` がセッション中の保留候補 (`pendingContinue`) として保持し、`TitleScene.setContinueAvailable(true)` でタイトル画面メイン段の「シングル」の 1 行上に素テキスト行「つづきから」を出す。候補が無い場合は行自体を表示しない。
- **再開は明示的な選択でのみ**: 「つづきから」のタップ、またはタイトル画面専用の新コマンド `selectContinue` (キー `C`、`KeyboardManager` が発行しタイトル以外では無視される) で初めて、保持していた state を既存の `startSingle(state)` 経路で再開する。再開した候補は消費され、行も消える。
- **URL param の除去は従来通り**: 採用された候補が URL `?state=` 由来のときだけ、起動時に param を除去する (Issue #56 の rationale — 共有 URL が毎リロード localStorage の進捗を握り潰し続けないようにする — は #133 でも維持。変わるのは「捕捉 = 自動開始」ではなく「捕捉 = つづきから候補」という点だけ)。URL 候補が不正 / 終端で localStorage 候補が採用された場合は、従来通り param は除去しない。
- **プレイ中の自動セーブは不変**: タブ非表示時などに現局面を localStorage へ保存する Issue #56 の自動セーブは変更しない。変わるのは保存された局面の使われ方 (自動復元 → タイトル経由の再開) のみ。
- **ゲーム中退出でも候補を差し替える (Issue #342)**: 候補化は起動時に限らない。ゲーム画面から「もどる」/ Esc でタイトルへ退出する際は、中断 (一時停止) した局面が保存され、保存内容で保留候補が差し替わって同セッションのタイトルにも「つづきから」が出る。詳細は下記「戻るボタン (Issue #134)」参照。

### 全モード共通レジューム (Issue #372)

Issue #372 で保存・復元は全モード共通の仕組みに一般化された:

- **保存形式**: 新 codec `src/persistence/resumeCodec.ts` の `ResumeSave` (エンベロープ `{ v: 1, save }`、形式バージョンは gameStateCodec の v3 とは別定数)。モード判別共用体 (`single` / `problemSingle` / `battle` / `problemBattle`) で、GameState 本体の検証は `gameStateCodec` の `validateGameState`、ProblemDefinition の検証は `validateProblem` に委ねる (二重実装なし)。棋譜スナップショット・カーソル・消費回数には有界な構造チェック (件数上限・値域、カーソル上限 `RESUME_MAX_CURSOR`) を課し、終端 state を含む保存は受理しない。スロットキーは `amanuma:save:v1` のまま単一スロット (最後に遊んだモード 1 件のみ)。後方互換は作らず、旧形式 (GameState エンベロープ) は `loadResume` が読み捨ててスロットを空にする。URL `?state=` は従来通り GameState codec の単一局面共有で不変であり、起動プランでは single 相当として包まれてローカル候補より優先される。
- **保存トリガ**: 全モード共通の `persistCurrentRun()` (main.ts) が唯一の保存入口で、サイトは {1 手境界 (両シーンの `onMoveBoundary` = PlayerBoard の `onPieceSpawned`、棋譜配線の後段), `visibilitychange` (hidden), `pagehide` (新規), `exitGameToTitle` (対戦にも拡大)} に限る。終端 (cleared / gameover / 問題成否 / 対戦決着 — 決着は勝者側 status が playing のままのため BattleScene の settled でも判定) を検出したら保存せずスロットを clear に倒し、`showResult` でも clear する。新規ラン開始 (`beginRun` / `startProblem`) では旧スロットを clear する (再開経由の開始では clear しない)。
- **復元**: 起動は必ずタイトル着地し、「つづきから」は kind で分岐する。問題は `sessionFromProblem` でセッションを再構築し、`createPieceSource` を復元 state の `clearsSinceSeven` に束ねて生成したソースを保存消費回数だけ早送りして差し込む (消費回数は main が計数ラッパで保持し、初期キュー生成の 2 回を含む)。対戦 (通常) はマッチシード + 共有ストリーム 4 消費者のカーソル (描画回数、`TrackedConsumer`) を保存し、`BattleScene.restoreMatchPosition` が reset + 各消費者の前進で位置を再現する。問題対戦は共有カーソルではなくプレイヤーごとの問題ソースで列を再現する。棋譜は `KifuRecorder.snapshot()` / `restore()` で保存に含め、復元したランでも対局開始からの全手が記録される (棋譜ファイル形式 version 1 は不変)。問題の `lockedMoves` / `problemPendingSevenRunKeys` は PlayerBoard の getter / `restoreProblemProgress` (initWithState の後に当てる契約) で復元する。fallingBlock=null の中断局面の復元はモード別に異なる: 通常シングルは startSingle の ensureFalling がソース無し (Math.random) で開始時に即時補充する既存挙動であり、回復スポーンを待たない。問題シングルは復元ソースで先にスポーンしてから開始する (ensureFalling が Math.random で補充しないため)。対戦 (通常 / 問題) は initWithStates では補充せず、ポーズ解除時の回復スポーンが共有消費者 / 復元済み問題ソースから引く。
- **制限**: シードなし問題 (board + dealt のみ) の生成区間は Math.random のため早送り一致は原理的に不可能。保存・復元自体は行い、盤面・手数・スコア・目標は正しく戻る (docs/rules.md にも明記)。
- **申し送りの受容 (Issue #372 レビュー SHOULD-3)**: 保存構築 (`buildCurrentResumeSave` / `trackProblemSources` / `buildRestoredProblemSources`) は main.ts のクロージャ内にあり、本 PR では切り出さない。テストは「シーン + アダプタの合成による契約の再現 + main.test.ts の静的ガード」で固定しており、テスト設計書 §7-11 の純粋モジュールへの切り出しは将来課題として明示的に受容する。

## お題データ

お題 (初期盤面) は `src/data/puzzles.json` に集約する。

### JSON スキーマ

```jsonc
{
  "version": 1,
  "puzzles": [
    {
      "id": "tutorial-01", // 一意の識別子
      "title": "初級", // 表示名
      "cols": 5, // 列数 (現状は 5 想定)
      "rows": 10, // 行数 (現状は 10 想定)
      "board": [
        // 行配列、長さは rows、各行は cols 文字
        ".....", //   "." = 空セル
        ".....", //   "1"〜"7" = ブロック値
        "..1..", // 行順は JSON の 0 行目 = 最上段、最後の行 = 最下段
        "...",
      ],
      "nextBlocks": [3, 4, 2], // 任意。最初に降ってくるブロックのキュー (初期 Next キューに使うのは先頭 2 つ)
      "difficulty": "easy", // 任意。難易度分類: "easy" | "normal" | "hard" (下記「難易度・用途分類」参照)
      "mode": "single", // 任意。用途分類: "single" | "battle" (同上)
      "targetBlocks": [
        // 任意。お題の 7 ブロックの位置 (情報用途)
        { "row": 8, "col": 2 }, //   row / col は GameState 座標 (0 = 最上段)
      ],
    },
  ],
}
```

### `board` 文字列表記の規約

- 各文字: `.` = 空、`1`〜`7` = ブロック値
- 行数は `rows` と一致、各行の長さは `cols` と一致 (`buildGameStateFromPuzzle` が検証)
- **JSON の 0 行目が最上段、最後の行が最下段** (= `GameState.board[r][c]` と同じインデックス)
- 「下が詰まり、上が空」になるように人間が編集する想定

### 難易度・用途分類 (Issue #53)

`PuzzleDefinition` に任意フィールド `difficulty` (`PuzzleDifficulty`: `'easy'` | `'normal'` | `'hard'`) と `mode` (`PuzzleMode`: `'single'` | `'battle'`) を追加した。後方互換のため型上は任意だが、`puzzles.json` の全お題は必ず両方を指定する。`buildGameStateFromPuzzle` は両フィールドが存在する場合に値の妥当性を検証し、不正値なら従来通り throw せずエラーの `PuzzleLoadResult` を返す。

同梱お題は従来の 3 件 (tutorial-01 / 02 / 03) から 9 件に増えた:

| id          | title        | difficulty | mode   | ターゲット 7 の数 | 積み上がった行数 |
| ----------- | ------------ | ---------- | ------ | ----------------- | ---------------- |
| tutorial-01 | 初級         | easy       | single | 1                 | 4                |
| tutorial-02 | 中級         | normal     | single | 3                 | 6                |
| tutorial-03 | 対戦標準     | normal     | battle | 2                 | 5                |
| easy-01     | やさしい     | easy       | single | 1                 | 3                |
| easy-02     | やさしい対戦 | easy       | battle | 1                 | 4                |
| normal-01   | ふつう       | normal     | single | 2                 | 6                |
| normal-02   | ふつう対戦   | normal     | battle | 2                 | 6                |
| hard-01     | むずかしい   | hard       | single | 4                 | 8                |
| hard-02     | むずかしい対戦 | hard     | battle | 3                 | 7                |

難易度は easy → normal → hard の順に、ターゲット 7 の数と初期盤面の積み上がり (行数) が増える勾配になっている。分類は難易度 3 段階 × 用途 (single / battle) の組み合わせで付ける。

分類での絞り込みは `src/data/loadPuzzle.ts` の新関数で行う:

- `listPuzzlesByDifficulty(difficulty)` — 指定した難易度のお題だけを返す
- `listPuzzlesByMode(mode)` — 指定した用途のお題だけを返す

`listPuzzles()` (全件) は従来通りで、`PuzzleRotation` は任意のお題リストを受け取れるため、絞り込んだリストをそのままローテーションに渡せる。難易度・用途による選択 UI は Issue #108 で実装した (下記「ゲームモード (Issue #108)」参照)。`PuzzleRotation` は復元時などのフォールバックとして残る。

### ゲームモード (Issue #108 / #148)

モード / シングル・バトル / 難易度を直交する 3 軸として追加した (#125 の選択 UI 配線を本 Issue に統合)。Issue #148 でモードを 3 種から 2 種に整理した (設計判断は本節末尾の「Issue #148 の設計判断」参照)。

- **ラン設定の保持場所**: `GameState` の任意フィールド `mode` (`'timeAttack' | 'scoreAttack'`、Issue #148 で `'puzzle'` を廃止) / `difficulty` (`'easy' | 'normal' | 'hard'`) / `elapsedMs` (number)。いずれもプリミティブのみで、GameState の直列化可能性を保つ。定義データ (`PuzzleDefinition`) には可変のラン設定を入れない。未指定の旧 state は純粋関数 `gameModeOf` / `gameDifficultyOf` (`src/game/mode.ts`) が既定値 (`timeAttack` / `easy`、Issue #148 で既定モードを変更) に正規化する。codec (`gameStateCodec`) は 3 フィールドを任意項目として検証し、不正値なら全体を棄却する (#108 自体は形式バージョンを上げず任意フィールドとして追加した — 現行の v3 形式 (Issue #110) にもそのまま相乗りし、v2 セーブのラン設定も移行読み込みで保持される。追加項目のみの非破壊変更という点は、はみ出し系フィールドと同じ。ただし明示的な null の扱いは異なり、はみ出し系フィールド (`overflowCells` / 旧 `overflowBlock`) は null を「無し」として受け入れるのに対し、ラン設定 3 フィールドは null を不正値として全体を棄却する)。Issue #148 の codec 移行 (旧 `'puzzle'` の読み替え) は下記「Issue #148 の設計判断」参照。
- **純粋ロジックは `src/game/mode.ts`**: タイムアタックのクリア判定 `isTimeAttackCleared(state)` (盤面セル + はみ出しセルの 7 の個数 `countSevens` が 0 ならクリア。スコアアタックでは常に false)、経過時間 `advanceElapsedMs` / `formatElapsedMs`、開始盤面選択 `chooseStartingPuzzle(puzzles, difficulty, battle, rng)` (難易度 × 用途の一致プール → 難易度のみ一致 → 全件のフォールバック付き、RNG 注入可能)。いずれも PixiJS / DOM / Math.random / Date.now 非依存で境界値テストを持つ。
- **クリア判定の配線 (Issue #148)**: `PlayerBoard` は連鎖解決後とお邪魔 settle 後の 2 か所で `isTimeAttackCleared` を判定し、クリアなら水面判定・次スポーンより前に `status = 'cleared'` を確定して `onTimeAttackComplete` を発火する (クリアは水面ルールより優先)。Issue #83 以前に存在したクリア判定と同じ方式・優先順位を、タイムアタックに限定して復活させたものである。あわせて空振り防止のゲートがある: `PlayerBoard` はトリガーとなったピースが固定される前の時点の `countSevens` を保持し、1 個以上あった場合にだけ終了時の 0 を「最後の 7 が消えた」クリアとして扱う (7 が最初から無い盤面では即クリアにならない。固定後に取ると固定したピース自身の 7 がゲートを武装させてしまう)。Issue #108 の 777 終了配線 (`ChainRunner.runChain` の `shouldStopAfterStep` フックと `is777Clear`) は撤去した。
- **経過時間**: `PlayerBoard.update` が `status === 'playing'` の間だけ `advanceElapsedMs` で `state.elapsedMs` を進める (ポーズ・終端では止まる)。シングルの右上表示は両モードとも表示器の `full` モード (スコア + 差分 + 経過時間) で、`state.elapsedMs` は経過時間行の駆動に使う (Issue #148 で `time` モードへの切替を廃止。詳細は下記「スコア表示 (Issue #109)」参照。ミリ秒精度の `TIME: M:SS.mmm` 表示は ResultScene のリザルト表示のみ)。
- **バトル**: `BattleScene` は各盤面の `onTimeAttackComplete` を先着確定 (`settled`、Issue #60 の不変条件と同じ逐次発火の前提) で勝敗に変換し、専用コールバック `onP1TimeAttackWin` / `onP2TimeAttackWin` (未指定なら通常の勝ちコールバック) を発火する。スコアアタックバトルは新経路を使わず、従来通り相手の gameover のみで決まる。
- **タイトル選択段**: `TitleScene` は 3 段構成になった。メイン段 (シングル / バトル / 問題 / 設定) でシングル / バトルを選ぶと選択段 (モード循環行 / 難易度循環行 / はじめる) へ進み、「問題」を選ぶと問題段へ進む (Issue #187)。モード循環行は Issue #148 で タイムアタック → スコアアタック の 2 択循環になった。既定は タイムアタック / やさしい。選択段は素テキスト行で、行配置は `titleLayout` が決める (行間 `setupLineHeight` 42 / 46)。Issue #224 で選択段の行スタックは右下へ移り (下端アンカー、`setupStartY` landscape 172 / portrait 207)、「もどる」は選択段・問題段とも行スタックから外れて左上の独立要素になった (ロゴの下、`titleBackPosition`)。開始は `onStartGame(kind, selection)` で `main.ts` へ通知される。段の変化は `onStageChange` で `main.ts` へ通知され、問題パネルの表示同期 (`syncProblemPanelMode`) に使われる。
- **問題段のサブフェーズ (Issue #223)**: 問題段は `problemPhase` ('players' | 'form') を持つ。players フェーズではメイン段と同じ生成画像 (シングル / バトル) の人数行を右下に表示し、選んだ人数を `problemPlayers` に記録して form フェーズへ進む。form フェーズでのみ DOM の問題パネル (フォーム) が表示され (`problemPanelModeFor` がフェーズも見る)、フォームに人数フィールドは無い (読み取り専用行のみ)。フォームへの入場時にエディタの指定の `battle` をフェーズ選択 (`titleScene.getProblemPlayers()`) で初期化する (Issue #267)。テキストから採用した指定の `battle` はその後優先される。Issue #133 以降は、再開可能なセーブがあるときだけメイン段の先頭 (「シングル」の 1 行上) に「つづきから」行が同じ素テキスト行として加わる (選択段では出ない。詳細は上記「起動プランと『つづきから』(Issue #133)」参照)。
- **開始とリスタート**: `main.ts` は `runSelection` (モード + 難易度) と `runPuzzle` (開始時に `chooseStartingPuzzle` で選んだお題) を保持し、`buildGameStateFromPuzzle(puzzle, { mode, difficulty })` で state を構築する。リスタート (R / リザルトの「もう一度」) は同じお題・同じ設定で再構築するため、選択したモード/難易度が維持される。「つづきから」で再開する場合 (Issue #133、旧来の復元起動) は state 自身のラン設定を引き継ぐ。
- **リザルト**: `ResultScene` に kind `'timeAttack'` (見出しは Issue #148 で「777達成!」から「クリア!」へ変更) と `elapsedMs` オプションを追加した。`elapsedMs` がある場合はスコア行の位置に `TIME:` を優先表示する。モード別の表示分岐は rules.md「リザルト表示」参照。提示方法は Issue #150 で変更した (決着時に別画面へ遷移せず、最終盤面の上にオーバーレイ表示する。下記「リザルトオーバーレイと盤面凍結 (Issue #150)」参照)。

#### Issue #148 の設計判断

- **2 モードへの整理**: Issue #108 の 3 モード (お題 / タイムアタック / スコアアタック) のうち「お題」と「タイムアタック」は実質同じゲームだった (お題 = 目標の 7 が積まれた盤面で時間を競う遊び) ため、オーナー判断 (2026-12-12) で統合した。残る 2 モードは **タイムアタック = お題のゲームそのもの** (シングルはクリアタイムが結果、バトルは先着クリアが勝ち) と **スコアアタック = エンドレス** (ターゲットなし、水面ルールのトップアウトまでスコアを競う) で、難易度は両モードに直交する軸として残る。タイトルの既定は タイムアタック / やさしい。
- **777 終了の廃止**: Issue #108 の「777 を初めて成立させた時点でラン終了」は廃止した。7 が 3 つ以上連続する特別消去そのものは通常のゲーム内メカニクスとして残り、ランを終わらせるのは盤面の 7 の全消し (クリア) のみである。
- **クリア勝ち経路の復活とゲート**: Issue #83 で撤去した「ターゲット 7 全消しで `cleared`」の判定方式・優先順位 (連鎖解決後 → お邪魔 settle 後、水面ルールより優先) をタイムアタック限定で復活させた。ただし無条件の復活ではなく、トリガーとなったピースが固定される前の時点で 7 が残っていた場合に限る空振り防止ゲートを付けた (お題として成立していない局面で、7 が最初から無いことをもって即クリアにしないため)。
- **codec の decode 移行**: セーブ形式のバージョンは v3 のまま上げない。旧 `'puzzle'` セーブは検証では受理し、復元時に `'timeAttack'` へ読み替える (追加・読み替えのみの非破壊変更)。#133 の「つづきから」候補も同じ codec を通るため、旧 puzzle セーブはタイムアタックとして再開される。それ以外の不正なモード値は従来通り全体を棄却する。
- **ニキシー表示の full 統一**: Issue #109 と #108 の連携 (タイムアタック時は表示器を経過時間のみの `time` モードへ切り替える) を見直し、シングルの表示器は両モードとも `full` (スコア + 差分 + 経過時間) に統一した。タイムアタックもスコアが付くお題ゲームになったため、プレイ中にスコアが見えないのは不自然という判断で、クリアタイムはリザルトで表示する。時刻の駆動は表示レイアウトと独立に維持する: タイムアタックでは従来通り `state.elapsedMs` が正典で表示器はそれに同期し (復元したランは保存時点から時計が再開する)、内部時計は進めない。

### 問題とシード付き開始 (Issue #169)

詰将棋型の「作られた問題」を、シードで決定論的に再現できる形で追加した。プレイヤー向けの形式仕様は rules.md「問題 (詰め問題) とシード付き開始」参照。ここでは仕組みだけを記す。

- **シード PRNG (`src/game/seededRng.ts`)**: 文字列シードを FNV-1a で 32bit 整数へハッシュし、mulberry32 で `[0, 1)` の列を生成する (`hashSeed` / `createSeededRng`)。プラットフォーム非依存の整数演算 (`Math.imul` と符号なしシフト) のみで実装するため、同じシードからは再起動・別マシンでも常に同じ列が得られる。お邪魔値 1 つを引く `generateGarbageValue(rng)` もここに置き、従来の `Math.floor(rng()*6)+1` と同じ式・同じ分布を保つ。本モジュールはシード付き開始・問題開始の経路でのみ使い、シードなしの通常ゲームは従来通り `Math.random` で不変。
- **目的別ストリーム (`src/game/problem.ts`)**: シードは接尾辞を変えてハッシュし直すことで目的別の独立ストリームに分ける: `${seed}:board` (盤面を明示しないシード問題の初期盤面生成)、`${seed}:dealt` (配布列: ピースの形と各セル値、Next キューを含む)、`${seed}:garbage` (お邪魔値 1..6)。ストリームが独立しているため、あるストリームの消費が別のストリームを乱さない (お邪魔の発生タイミングで配布列がずれることはない)。シード盤面生成 `generateSeededBoard` は既存お題の形に倣い、各列に 2〜4 個の 1 / 2 主体ブロックを積み、その中の 1〜3 個を 7 に置き換える。
- **配布列 (`createPieceSource`)**: 明示 `dealt` を先頭から順に配り、尽きたら `${seed}:dealt` の生成列、シードも無ければ `Math.random` の生成列で補充する。同じ問題から 2 つのソースを作れば同一列が得られるため、バトルでは両プレイヤーに独立した同一ビルド (同じ初期盤面・同じ配布列) を渡す (Issue #147 の一般化)。`buildGameStateFromProblem` が問題定義から開始 `GameState` (初期キューは配布列の先頭 2 ピース) と、スポーン補充を担う `pieceSource` とお邪魔専用 `garbageRng` をまとめて返す。`GameState` にはシードをプリミティブフィールド `seed` として持たせる (プレイ中のシード表示・コピー用)。
- **問題形式と検証 (`src/types/Problem.ts` / `problem.ts`)**: `ProblemDefinition` は不変の定義データ (規律2: 定義データと実行時状態の分離) で、初期盤面 (文字列行配列 or シード生成) + 配布列 (seed or 明示 dealt) + `goal` + セッション設定 (`mode` / `battle` / `difficulty` / `garbage`) を持つ。`validateProblem` / `parseProblem` / `serializeProblem` が JSON との往復を担い (parse → serialize → parse で同一)、不正入力は throw せず `{ ok: false, error }` の結果型 `ProblemResult` で返す (盤面もシードも無い問題、範囲外の値、不正な goal 等はすべて却下)。`parseProblem` は棋譜形式 (`kind: 'amanuma-problem-kifu'`) で渡された場合にヘッダの問題定義を取り出す。
- **目標評価 (`evaluateProblemGoal` / `hasSevenRunClear`)**: 目標は `make777` / `clearTargets` / `scoreWithinMoves` の 3 種 (型は `ProblemGoal`)。評価は純粋関数 `evaluateProblemGoal` が担い、`PlayerBoard.finishProblemIfDecided` が連鎖シーケンスの確定時点 (自分の連鎖後 / お邪魔 settle 後) に、水面ルール・次スポーンより前に呼ぶ。成功なら `status = 'cleared'`、失敗 (`scoreWithinMoves` の手数超過のみ) なら `'gameover'` で終了し、`onProblemEnd` で結果 (成功可否・使用手数・スコア) を通知する。777 系特別消去の検知 `hasSevenRunClear` は消去直前の盤面 + 消去位置集合に対して、値 7 のセルが縦または横に 3 個以上連続して消去対象に含まれるかを見る (消去後では値が失われるため、`runChain` の `onClear` で判定する)。`clearTargets` には空振り防止ゲートがある: シーケンス開始時点で盤面にあった 7 の個数が 1 個以上の場合にだけ、残り 0 を成功とする (最初から 7 が無い盤面は成功にならない。タイムアタックのクリアゲートと同じ考え方)。**問題目標が未設定 (`setProblemGoal(null)`) の間は評価自体を行わない**ため、通常モードの終了条件には一切影響しない (Issue #148 の 777 終了廃止を維持。make777 の成功終了は問題挑戦時のみ)。
- **手数と棋譜互換レコード**: `PlayerBoard` はロックが成立したピースを手として記録する (`recordLockedMove`: 手数 `movesUsed` と、ロック時のセル集合 + アンカー位置の手リスト `lockedMoves`。通常着地・ハードドロップの両経路で同じ形)。問題は「手が空の棋譜」として設計し、挑戦記録は `ProblemKifu` (`{version, kind: 'amanuma-problem-kifu', problem, moves, outcome?}`、`makeProblemKifu` / `serializeProblemKifu`) で組み立てる。現時点では `main.ts` の `recordProblemKifu` がコンソールへ記録するのみで、ダウンロード / 再生 UI は Issue #168 の範囲 (未着地)。
- **既存お題の変換 (`problemFromPuzzle`)**: Issue #53 の `PuzzleDefinition` を問題形式へ変換する機構のみを用意した (盤面はそのまま、`nextBlocks` は 1 セルピースの明示配布列に、目標は既定で `clearTargets`)。お題データ自体の移行は行っていない。
- **開始経路の配線 (`main.ts`)**: 問題開始は専用のシーン遷移を足さず、既存の開始経路に寄せる (Issue #146 の静的ガードが開始元・遷移の集合を固定しているため)。`startProblem(session)` が共通入口で、シングルはビルド済み state を `pendingProblemSingle` 経由で `startSingle` に消費させ、バトルは 2 つの独立ビルドを `pendingProblemBattle` 経由で渡す。リスタートは同じ問題を `buildGameStateFromProblem` で再構築する。通常開始 (`beginRun`) は `clearProblemSession()` で問題セッション・目標・決定的ソースをすべて解除するため、通常プレイへ問題の状態が漏れることはない。
- **リンク開始 (`src/game/problemUrl.ts`)**: 純粋関数 `parseProblemFromSearch(search)` がクエリを解釈する。問題パラメータが無ければ null (通常起動、Issue #133 の経路へ)、あれば `{ ok: true, session }` か `{ ok: false, error }` を返す。`main.ts` の bootstrap は通常の起動プランより後に本モジュールで URL を解釈し、正常な問題リンクなら `stripProblemQueryParams()` でパラメータ (problem / seed / goal / goalScore / goalMoves / mode / players / difficulty / garbage) を URL から除去してから `startProblem` でタイトルを経由せず直接開始する。不正なリンクは開始せずタイトルに留まる。リンクが作る問題は `id: link-<seed>`、`cols: 5` / `rows: 10` 固定で、盤面明示の問題は URL に載らない (問題テキスト取り込みが補完経路)。生成側 `buildProblemQuery` / `buildProblemUrl` は全パラメータを明示的に書き出し、`sessionFromProblem` が問題定義からリンク用セッション (既定: mode = scoreAttack、difficulty = easy、バトル問題の garbage = OFF) を組み立てる。パース側の既定値は problemUrl.ts の冒頭表が正本。
- **問題パネル (`src/lib/problemPanel.ts`)**: canvas 外の DOM オーバーレイで、表示切替とコールバックだけを持つ最小 UI (ゲーム本体には依存しない。DOM が無い環境では全て no-op)。タイトル画面の問題段の form フェーズのときだけ問題開始エディタ (フィールドと JSON テキストが 1 つの指定の 2 ビューである単一エディタ、Issue #267) を出し、タイトルのメイン段・選択段・players フェーズにはフォームを出さない (Issue #187 / #223)。配置は両モードとも右下 (Issue #224: problem モードは right 12px / bottom 40px でフッターを避け、game モードは `problem-panel--game` クラスで right / bottom 12px)。エディタは表示中のテキストを `parseProblemFromSearch` (URL / クエリ) と `parseProblem` (JSON) で解釈して有効性を判定し、「はじめる」は表示テキストからパースした指定を `onStartProblem` で渡し、URL 開始と同じ `startProblem` + `verifyStartedProblem` の経路で開始する。シード付き / 問題プレイ中は現在のシード表示と「シードをコピー」「リンクをコピー」、それ以外 (通常プレイ) では非表示。表示モードの切替は `main.ts` の `syncProblemPanelMode` が担い、`setActiveScene` と、TitleScene の段変更通知 (`onStageChange`) の双方から呼ばれる。共有リンクは `currentProblemSession` から `buildProblemUrl` で都度生成するが、リンクで完全に表現できる純シード問題 (盤面・明示配布列なし) のセッションに限る (`isShareableProblemSession` が判定し、それ以外ではパネルのリンクコピーも表示されない)。
- **バトルの扱い**: バトル問題では両盤面に同じ問題目標を設定し、先に目標を達成した側・失敗した側の結果を `BattleScene` の `onProblemEnd` 経由で受けて `lastProblemOutcome` に保持する。勝敗リザルトの詳細行には、決着を決めた側の結果を使う: `BattleScene` が確定時点で決着側の outcome を捕捉して勝ち通知の引数で運び、`main.ts` の勝敗コールバックはそれを `lastProblemOutcome` より優先する (Issue #200 レビュー M1。勝ち通知が連鎖静定まで遅延する間に相手側の `onProblemEnd` が発火しても、詳細行が相手側の結果に化けない)。お邪魔は `BattleScene.setGarbageEnabled` で切り替え、`transferGarbage` は OFF の間、相手の保留へ送る前に破棄する (消費自体は行う)。問題のお邪魔可否は純粋関数 `isGarbageEnabled` (シングルでは不問、バトル問題では `garbage ?? false`) が決める。通常開始では `clearProblemSession` が `setGarbageEnabled(true)` に戻すため、通常バトルは従来通り ON で不変。
- **リザルト**: 問題の結果は手数が第一の指標で、`main.ts` が詳細テキスト `${movesUsed} 手 / SCORE: ${score}` を `ResultScene` の `detailText` として渡す (シングルは `onProblemEnd`、バトルは勝敗コールバックが勝ち通知で運ばれてきた決着側の outcome から組み立てる)。
- **既知の制限**: `GameState.seed` は gameStateCodec の往復対象に含めない (codec の形式を変えないための意図的な選択)。そのため復元したランはシード表示なしで再開する。問題棋譜のエクスポート / 再生 UI は Issue #168 の範囲。

#### 解あり検証ソルバー (Issue #175)

問題が手数制限内に解けることを、実際に解いて構成的に示す仕組み。プレイヤー向けの意味は rules.md「解あり検証」参照。

- **結果は 2 状態だけ (用語規律)**: `solveProblem` / `verifyProblem` (`src/game/problemSolver.ts`) は `'verified'` (模範解答の手列つき) か `'unverified'` を返す。「解なし」という結果は型にも形式にも存在しない — 探索の打ち切り (予算切れ) と本当の解なしは区別できないため、検証側は決して解なしを主張しない。
- **シミュレーションの一本化**: 1 手の適用は棋譜リプレイ (`simulateKifu`、Issue #168) と実プレイが共有する純粋関数の列そのもの (着地計算 `findLandingRow` → ロック `lockFallingBlock` → ロック直後 settle `settleAfterLock` → 連鎖 `runChain`、待機時間はすべて 0) を使う。ソルバーは自分のコピー上でのみシミュレーションし、ライブの `GameState` を一切触らない。お邪魔はシングル問題の検証では発生しないため扱わない (バトル問題も P1 側の単独解決として検証する)。
- **探索 (幅優先)**: 幅優先探索で最短の解を先に返す。1 手 = 配布列の次の 1 ピースを 1 回置くこと。配置候補は「スポーン姿勢から右回転 0〜3 回の姿勢 (重複は除く) × アンカー列」の落下配置のみで、着地行は `findLandingRow` が決める。**落下中の横移動で張り出しの下へ滑り込ませる配置は探索範囲に含めない** — その種の解しか持たない問題は unverified になるだけで、誤った検証済みには決してならない。ロックできない配置 (固定が全体 no-op) は候補から除外し、連鎖解決後にはみ出しセルが残る分岐は水面ルールで打ち切る (ただし目標達成の判定は実プレイと同じく水面ルールより先に行う)。
- **枝刈り**: 盤面の正規直列化 (`encodeBoardRows`、棋譜側の codec を再利用) と深さをキーに訪問済み局面をメモ化する。同じ深さで同じ盤面に同等以上のスコアで到達済みなら再展開しない (同じ深さでは次に来るピースも残り手数も同一なので、その到達が他方を支配する)。深さが違えば次に来るピースが異なり未来が変わるため、深さをまたいだ支配は成立しない — キーには必ず深さを含める。
- **予算 (名前付き定数、`problemSolver.ts`)**: `SOLVER_MAX_NODES = 20_000` (展開した配置シミュレーション数の上限)、`SOLVER_MAX_MS = 3_000` ms (経過時間の上限。計測は `SOLVER_TIME_CHECK_INTERVAL_NODES = 32` 展開ごとに行い、計測自体のオーバーヘッドを抑える。ただし 1 回の配置シミュレーションは原子的で中断できないため、時間予算はシミュレーションの間にのみ効き、単発のシミュレーション分だけ超過しうる)、`SOLVER_DEFAULT_MAX_MOVES = 10` (手数上限を持たない目標 `make777` / `clearTargets` の既定手数上限)。`scoreWithinMoves` では目標自身の `maxMoves` が常に優先される。実効手数上限は `min(手数上限, ノード上限)` で頭打ちになる (深さは展開数を超えられないため結論は変わらず、巨大な `maxMoves` でも配布列を事前に実体化しない。ピースは深さごとに遅延生成する)。いずれの予算を超えても結果は unverified。テスト・著者ツール向けに `SolverOptions` で上書きできるが、既定値が製品側の契約である。
- **決定的ゲート**: シードが無く明示配布列が実効手数上限に満たない問題は、末尾の配布が `Math.random` 依存になり検証ラインがプレイヤーの受け取る列と一致しないため、探索せず unverified を返す。ソルバーは `Math.random` を一切消費しない (バックグラウンド検証がライブゲームの配布列をずらさないため。初期キューの生成が配布列を超えて引く場合も、構築専用コピーで決定的に保つ)。
- **検証記録と棋譜**: `verifyProblem` は解が見つかれば、検証記録 `verification: { solvable: 'verified', solution }` を付けた問題定義のコピー (入力は mutate しない) と、模範解答を手列に持つ棋譜互換レコード (`makeProblemKifu`) を返す。`verification` は問題形式の任意フィールドで、検証・直列化 (`validateProblem` / `serializeProblem`) はこのフィールドも往復する。持たない従来形式の問題はそのまま読み込める (後方互換)。
- **開始時検証とパネル表示 (`main.ts` / `problemPanel.ts`)**: 問題開始 (取り込み / シード / リンクの全経路) のたびに、`main.ts` が未検証の問題について `verifyProblem` をバックグラウンドで 1 回だけ起動する (fire-and-forget で、開始はブロックしない)。検証済みになったらセッションの問題定義を検証済みコピーへ差し替え、問題パネルがシード表示の隣に「解あり検証済み」マーカーを出す (検証済みのときだけ表示し、未検証では何も出さない)。

### ローテーション

`PuzzleRotation` クラスでお題を巡回する。

- `current()` — 現在のお題
- `next()` — 順送り (末尾の次は先頭)
- `random()` — RNG 経由でランダム選択 (RNG はコンストラクタ引数で差し替え可、テスタビリティ確保)
- `reset()` — index を 0 に戻す

バトルモード (#21) では片方のインスタンスから `current()` を取り、両プレイヤーに同じ お題を渡すことで完全同一の初期盤面からスタートできる。

## 画面サイズ

- 800 x 650px (DESIGN.md の Game Canvas 仕様)

## ビルドコマンド

```bash
npm run dev       # 開発サーバー起動 (port 3000)
npm run build     # tsc + vite build
npm run preview   # ビルド結果プレビュー
npm run lint      # ESLint
npm run format    # Prettier
```

## 描画方針 (Issue #15)

ボード・ブロックの描画は `src/scenes/BoardRenderer.ts` が担う。旧 Phaser 版で `add.graphics()` を毎フレーム `clear()` → 再構築する素直な方針を採っていたため、PixiJS 移行後もそれを踏襲する。`BoardRenderer` は 1 個の `PIXI.Graphics` インスタンスを保持し、`update()` が呼ばれるたびに `clear()` してから盤面背景・枠線・全ブロックを描き直す。5x10 程度の盤面なら v8 の `Graphics` 再構築は十分軽量で、後続 Issue (#16 物理 / #17 着水 / #18-19 消去) で揺れ・波紋・消滅アニメを足す際にもこの「state を見て毎フレーム再描画」モデルがそのまま使える。一方、ブロック上の数字テキスト (`PIXI.Text`) は再生成コストが Graphics より高いため、`textPool` に保持して使い回す (毎フレーム visible のみ切り替える)。`GameScene` は `Application.ticker.add` で `BoardRenderer.update()` を毎フレーム呼ぶ。

## 水中物理 (Issue #16)

`fallingBlock` の縦方向落下は `src/physics/UnderwaterPhysics.ts` の `stepUnderwaterPhysics(state, deltaMS)` が司る。`GameScene` の Ticker 内で `BoardRenderer.update()` の **直前** に呼び出され、`state.fallingBlock.row` / `velocity` を mutate する。

### 物理モデル

1 次元 (縦) の自由落下 + 浮力 + 粘性抵抗:

```
a = WATER_GRAVITY - WATER_BUOYANCY - WATER_DRAG * velocity
```

ここで `WATER_DRAG` は難易度から導出される抵抗値と読み替える (Issue #362)。

ただし入水ゾーン内 (水面から `ENTRY_DRAG_DEPTH_ROWS` の深さ) では、抵抗係数に `ENTRY_DRAG * fade` が加わる (詳細は下記「入水ゾーンの減速 (Issue #81)」参照)。

| 定数                    | 値     | 単位   | 役割                                                 |
| ----------------------- | ------ | ------ | ---------------------------------------------------- |
| `WATER_GRAVITY`         | `18.0` | row/s² | 下向き重力加速度。通常重力より弱め                   |
| `WATER_BUOYANCY`        | `6.0`  | row/s² | 上向き浮力。重力の約 1/3 なのでブロックは沈む        |
| `WATER_DRAG`            | `1.6`  | 1/s    | 粘性抵抗係数 (速度比例)。終端速度を決める (ふつうの値。難易度別の実際の抵抗は `waterDragForDifficulty` で導出: やさしい `1.85` / むずかしい `1.40`、Issue #362) |
| `ENTRY_DRAG`            | `4.0`  | 1/s    | 入水ゾーンで上乗せされる追加の粘性抵抗係数 (#81)     |
| `ENTRY_DRAG_DEPTH_ROWS` | `1.5`  | row    | 入水ゾーンの深さ (水面からこの深さまで追加抵抗)      |
| `MAX_VELOCITY`          | `12.0` | row/s  | 終端速度の安全上限 (パラメータ調整・dt スパイク防御) |

積分は semi-implicit Euler (`v` を先に更新してから `row` を更新)。`deltaMS` は内部で `50ms` にクランプし、タブ非アクティブ復帰時の位置ジャンプを防ぐ。

### 入水ゾーンの減速 (Issue #81)

着水直後はほわっと減速してから再加速する手触りにするため、水面 (`WATER_ENTRY_ROW`) から深さ `ENTRY_DRAG_DEPTH_ROWS` (1.5 row) の入水ゾーンでは、水中式の抵抗係数に追加抵抗を上乗せする:

```
a = WATER_GRAVITY - WATER_BUOYANCY - (WATER_DRAG + ENTRY_DRAG * fade) * velocity
fade = 1 - smoothstep(深さ / ENTRY_DRAG_DEPTH_ROWS)   (水面で 1、ゾーン下端で 0)
```

- fade は深さに対する smoothstep (`3t² - 2t³`) で、ゾーン下端で 0 に滑らかに消えるため、ゾーン退出時に加速度は不連続に跳ねない。
- 追加抵抗は状態を持たずブロック中心の深さだけから導出する。フェーズ等の状態フィールドは持たないため、セーブ形式 (codec) は不変で、復元時も row から同じ挙動が再現される。
- 着水判定 (`enteredWater`) とスプラッシュ発火タイミングは従来通り (ステップ後に中心が水面を跨いだかで判定)。

速度プロファイル実測 (スポーン row=-2・静止から 16ms ステップでシミュレーション): 着水速度 約 7.5 row/s (自由落下の理論値 約 7.3 row/s、離散ステップ誤差込み) → 着水後 約 0.18 秒で谷 約 5.2 row/s (着水速度の約 70%) まで減速 → ゾーン通過は着水後 約 0.26 秒 → 通過 0.5 秒後には 約 6.6 row/s まで戻り、終端速度 7.5 row/s へ単調に近づく。底 (row=9) までの総沈降時間は 約 1.89 秒で、入水抵抗なしの従来式 (約 1.68 秒) 比 約 +12% に収まる。

### row 単位で計算する設計理由

物理は `row/s` 単位 (1 行 = `cellSize` ピクセル) で完結させ、ピクセル換算は `BoardRenderer` に任せる。こうすると `CELL_SIZE` (描画解像度) が変わっても物理パラメータを変えずに済み、テスト時も描画なしで挙動を検証できる。

### 境界処理

- 上端 (`row < SPAWN_ROW`): `row` を `SPAWN_ROW` (= -2、ビーカー上空のスポーン行。ブロック底面と水面の間隔がちょうど 1 セル, Issue #68 / #75) にクランプし、上向き速度を反発係数 `0.5` で反転。スポーンは上空から始まるため、水面 (`row = 0`) はクランプせず通過する。ブロック中心が水面を下向きに跨いだ瞬間 (row が -0.5 を跨ぐ) の着水判定は純粋関数 `enteredWater` (`src/game/spawn.ts`) が担い、着水スプラッシュは `BoardEffects.onEnterWater` が発火する。
- 下端 (`row > rows - 1`): `row` を `rows - 1` にクランプし、下向き速度を 0 にする。**着水後の board セル固定 (`board[r][c] = value`) や着水エフェクト (波紋・水しぶき・横揺れ) は本関数の責務外で、Issue #17 / #18 で実装する**。

### 範囲外

- 横揺れ (横方向の振動) は本 Issue ではスコープ外。Issue #17 で着水エフェクトと合わせて追加予定。

## 消去・連鎖ロジック (Issue #18)

旧 Phaser 版は `time.delayedCall(50ms)` でコールバック再帰していたが、PixiJS 移植では **Promise チェーン** で書き直した。`src/game/` 以下に純粋関数群 (`board.ts`) と、それを呼び出す非同期実行ロジック (`ChainRunner.ts`)、Next ブロック生成 (`randomBlocks.ts`) とスポーン処理・Next キュー進行 (`spawn.ts`) を集約。

### 消去ルール

- 縦または横に **連続した** ブロックの **任意の部分列** で合計が 7 になる箇所がすべて消える。
  - 例: `1+2+4`, `2+5`, `3+4`, `1+1+1+1+1+1+1`
  - 1 行の中に複数の合計 7 部分列があれば、すべて消去対象。
  - `null` セルを跨いだ合計はしない (= 区間は最小限の連続)。
- **7 ブロックは特別ルール**: 値 7 が **3 つ以上連続** したときだけ消える (`7+7` は消えない、`7+7+7` は消える)。単独の 7 (合計 = 7 の長さ 1 部分列) は通常ルールから除外する。
- 縦と横で同じセルが両方マッチしても、消去座標は集合 (`Set<number>`) で 1 つに統合する。

### 連鎖の Promise チェーン

`runChain(state, opts)` は以下を loop:

1. `findClearablePositions(state)` で消去対象を集める。空なら break。
2. `chainLevel++`。
3. `await delay(stepDelayMs)` (デフォルト 250ms) — 後続 Issue で着水・爆発エフェクトの間に挟むタイミング合わせ。
4. `clearCells(state, positions)` で実際に null 化。`state.score` と `state.chainCount` を更新。
5. `await delay(stepDelayMs)` — 爆発演出の見せ場用。
6. 重力適用 (Issue #107 で段階適用に変更): `applyGravityStep(state)` を繰り返し呼び、各ブロックが最終位置へ **最大 1 セルずつ** 進む。ステップ間に `await delay(gravityStepDelayMs)` (デフォルト 50ms、`GRAVITY_STEP_DELAY_MS`、`RunChainOptions.gravityStepDelayMs` で変更可) を挟み、`applyGravityStep` が false を返す (= もう動かない) 段階では待機せずループ先頭に戻る。盤面内ブロックでは最悪 9 セルで約 450ms、はみ出しブロックが空の列へ落ちる場合は 10 ステップで約 500ms が最悪となり、典型的な 1〜3 セルでは 50〜150ms かかり、落下と連鎖の成立過程が目で追える速さになる。

`applyGravityStep` は `board.ts` の純粋関数で、各ブロックを `applyGravity` が一括で置く最終位置へ向けて 1 セルだけ進める。繰り返し適用すると `applyGravity` 1 回と **完全に同じ最終盤面に収束** し、収束後は false を返して何も変えない (冪等)。はみ出しブロック (Issue #71) も自列の最上段より上のブロックとして参加し、1 ステップに 1 セルずつ沈む。`applyGravity` 自体は一括版として残る。

スコアリングは Issue #166 の式: ステップごとに「グループ基本点の合計 × 同時消し倍率 (グループ数 G に対して 1 + 0.5 × (G − 1)、G ≤ 1 なら ×1) × 連鎖倍率 n(n+1)/2」。グループ基本点は通常は「使ったブロック数² × 20」で、連続 7 のグループだけ基本点を置き換える (3 個 = 600、4 個 = 2000、5 個以上 = 6000)。お邪魔由来のブロックは通常ブロックと区別しない。グループ検出は `board.ts` の `findClearGroups` が正本で、`findClearablePositions` はその和集合。式は Issue #109 で `ChainRunner.ts` の `scoreGainForClear(groups, chainLevel)` に一本化し、ニキシー管表示の差分表示も同じ関数を使うため、表示と実加点がずれることはない。何も消えなければ `chainCount` を 0 にリセットして即解決する。お邪魔送信量は 1 手の合計スコアのしきい値ラダー (1 個目 = 200、2 個目 = 1000、以降 +1000 ごと、`garbageCountForMoveScore`) で、`PlayerBoard` が 1 手の全ステップ (初期連鎖 + お邪魔 settle の連鎖) の加点を `moveScore` に合計し、連鎖シーケンス完了時に `flushMoveGarbage` で 1 回だけ換算・確定して `onMoveComplete` 経由で BattleScene へ通知する (終了経路でも通知より前に確定する。state 差し替えで中断された手は破棄して送らない。Issue #166 改定)。

テスト時は `runChain(state, { stepDelayMs: 0, gravityStepDelayMs: 0 })` で待機を消せる。

### 着水 → 連鎖 → スポーンのフロー (`GameScene`)

`GameScene` の Ticker は以下のフローを毎フレーム回す:

1. `state.status !== 'playing'` または `isChaining` なら描画のみ。
2. `fallingBlock` が空中フェーズ (Issue #71) なら物理を進めずタイマーだけ減らす (下記「空中フェーズ」参照)。落下フェーズなら `stepUnderwaterPhysics(state, deltaMS)` で物理を進める。
3. `findLandingRow(state)` で着地 row (アンカー行) を取得し、アンカー行 (`fallingBlock.row`) がそれ以上なら着地と判定。満杯列では着地 row は負になり得る (はみ出し着地)。
4. 着地時は即固定せず、ロックディレイ (Issue #141、下記「ロックディレイと回転アニメーション」参照) が始まる: 着地音・着地演出はこの着地の瞬間に発火し、タイマー (`LOCK_DELAY_MS` = 500ms) が尽きてから row をスナップして `lockFallingBlock(state)` → `runChain()` を起動 (`isChaining = true`) する従来の固定パスへ進む。Issue #143 以降、`lockFallingBlock` は固定したセルの位置一覧を返し、`PlayerBoard.runBoardChain` が `runChain` の前に `settleAfterLock` (50ms ごとに 1 セル、`applyLockedCellsGravityStep`) でそのセルだけを落とし切る: ピースの連結はロックの瞬間に解け、接地していないセルはセル単位で落ちてから初めて消去判定に参加する。対象はロックしたセルだけに限定し、既存セルに対する判定 → 消去 → 重力の順序 (`runChain` の契約) は変えない。
5. `runChain` が解決したら:
   - タイムアタックのクリア判定 (Issue #148): 連鎖解決後 (とお邪魔 settle 後) に盤面の 7 が 0 なら `state.status = 'cleared'` で終了する (水面ルールより優先。トリガーとなったピースの固定前の時点で 7 が無かった場合は空振りクリアにしない。詳細は上記「ゲームモード (Issue #108 / #148)」参照)。スコアアタックではこの判定は行わず、合計 7 の消去は得点のみである (Issue #83 のスコア制)。
   - 水面ルール (Issue #71): はみ出しセル (`state.overflowCells`) が 1 つでも残っていれば `state.status = 'gameover'`。
   - どちらでもなければ `spawnNextBlock(state)` (`src/game/spawn.ts`) でスポーンする: Next キュー `state.nextBlocks` (常に 2 個、`NEXT_QUEUE_LENGTH = 2`。[0] = 次に落ちるピース、[1] = その次) の先頭ピースを新しい `fallingBlock` にセットし、キューを 1 つ進めて末尾を `generatePiece()` で補充する。スポーンは空中へ常に行うため、スポーン不能による `gameover` は無い。
6. `isChaining = false` に戻して通常ループに復帰。

### ブロック出現確率 (`randomBlocks.ts`)

旧仕様 (1〜6 各 17%、7 が 2%) は合計 104% で歪なため、本実装では「7 を 2% で抜き出し、残り 98% を 1〜6 で等分」する形に正規化。RNG は引数で差し替え可能で、テスト時に決定論的に検証できる。

### スポーンと Next キュー (Issue #68)

スポーン処理は `src/game/spawn.ts` の `spawnNextBlock(state, rng, opts)` に一本化した (旧実装は `PlayerBoard` / `GameScene` / `main.ts` に重複していた)。

- **Next キュー**: `GameState.nextBlocks: QueuedPiece[]` (Issue #110 でピース化) は常に `NEXT_QUEUE_LENGTH` (= 2) 個を保持する。[0] が次に落ちるピース、[1] がその次で、表示は `src/scenes/NextPanel.ts` (盤面右外に縦 2 段) が担う。プレビューはピース全体を枠内に収めて描く。表示にラベルは付けず、順序はサイズ・alpha・位置の階層のみで伝える (Issue #73)。お題からは `buildGameStateFromPuzzle` が先頭 2 つを 1 セルピースに変換して初期キューにする (お題定義側の `nextBlocks` は従来通り数値のまま)。
- **キュー長の不変条件と防御 (Issue #68)**: `GameState.nextBlocks` は常に `NEXT_QUEUE_LENGTH` (= 2) 個であることが不変条件で、生成元 (`loadPuzzle` の `buildGameStateFromPuzzle` / `gameStateCodec` の deserialize 検証) が保証する。一方、`spawnNextBlock` の `?? generatePiece(rng)` フォールバックと `NextPanel.setQueue` の長さ違いへの寛容な扱いは、`initWithState` 等で任意局面が渡された場合の防御として意図的に残す (通常経路では発火しない)。
- **スポーン**: `spawnNextBlock` はキューの先頭ピースを消費して `fallingBlock` にし (列 = ピース全体が盤面内に収まる中央寄せ、行 = ピースの一番下のセルが従来の 1 セルと同じ高さに浮く `SPAWN_ROW` 基準、速度 0)、キューを 1 つ進めて末尾を `generatePiece(rng)` で補充する。既に `fallingBlock` がある場合のみ何もせず `false` を返す。スポーン位置の占有はスポーンを妨げない (Issue #71 で `isSpawnBlocked` / `ignoreSpawnBlocked` を廃止)。
- **スポーン位置**: `SPAWN_ROW = -2` (ビーカー上空, Issue #75 で -1 から再定義)。ブロックは row -2 の 1 セルを占め、その底面 (board y=-1) と水面 (board y=0) の間隔はちょうど 1 セル (48px)。はみ出しブロックが乗る row -1 とは重ならない。ブロックはここで空中フェーズ (Issue #71、下記) を過ごしてから落ち、水面 (`row = 0`) を通過する (上端クランプは `SPAWN_ROW`、上記「境界処理」参照)。落下のうち中心が水面より上にある空中区間は浮力・粘性抵抗なしの自由落下 (加速度 = `WATER_GRAVITY` = 18 row/s^2) で、スポーン位置から着水まで約 0.41 秒・着水速度 約 7.5 row/s (理論値 約 7.3 row/s) の短い落下になる (Issue #75)。着水後は Issue #81 の入水ゾーン抵抗で一旦 約 5.2 row/s までほわっと減速してから水中終端速度 (約 7.5 row/s) へ再加速する (上記「入水ゾーンの減速」参照)。
- **ポップバック修正**: `BoardRenderer` の落下ブロック描画補間 (`FallingVisual`) は追随対象の `FallingBlock` 参照 (`owner`) を保持し、オブジェクトが変われば (= 新しいブロックがスポーンされれば) 補間状態を作り直す。旧実装は列一致だけで前ブロックの補間状態を引き継ぎ、新ブロックが着地位置からスポーン位置へバネで跳ね戻って見えていた。
- **セーブ形式のバージョン (Issue #68)**: `nextBlock` (単一) から `nextBlocks` キューへの変更は破壊的なため、`src/persistence/gameStateCodec.ts` の `GAME_STATE_FORMAT_VERSION` を 1 → 2 に上げた。v1 形式のセーブデータ / `?state=` URL は破棄される (deserialize で null になり、復元されず通常のお題ロードに進む)。
- **ピースモデルとセーブ形式 (Issue #110)**: キューのピース化・はみ出しのリスト化に伴い `GAME_STATE_FORMAT_VERSION` を 2 → 3 に上げた。v2 のセーブ / URL は破棄せず、deserialize 時に移行する (数値キュー → 1 セルピース、単一 `overflowBlock` → row -1 のはみ出しセル、`cells` を持たない `fallingBlock` → 1 セルとして解釈)。詳細は下記「多セルピースと回転 (Issue #110)」参照。
- **お邪魔由来マークとセーブ形式 (Issue #159)**: 盤面 (`board`) は値しか保持しないため、お邪魔由来かどうかは値と並行する任意フィールドで保持する — 盤面セルは `GameState.garbageCells?: boolean[][]` (盤面と同寸法の並行グリッド)、はみ出しセルは `OverflowCell.garbage?: boolean`。マークはお邪魔が盤面へ着地した時点 (`PlayerBoard.dropPendingGarbage`) でのみ立てられ、`src/game/board.ts` の重力系関数が値と対で運び、消去で値と一緒に消える。codec は両フィールドを v3 形式の任意の追加項目として検証・復元する (形式バージョンは据え置き)。無い旧セーブはマーク無し (= 全て通常色) として復元される。

### ゲーム画面レイアウト (Issue #75)

配置計算は `src/scenes/layout.ts` の純粋関数に集約し、シーン側は結果を適用するだけにする。

- **ビーカー下寄せ**: ゲーム画面 (シングル / バトル共通) の縦配置は下端アンカー。余白は盤面矩形ではなくプレート写真の見た目の底面から測る定数 `BEAKER_BOTTOM_MARGIN_PX = 16` で定義する。プレート写真は盤面矩形より下に約 50.2px はみ出す (`beakerPlateBottomOverflowPx`: 盤面高さ × (1 - BEAKER_INNER.bottom) / (BEAKER_INNER.bottom - BEAKER_INNER.top)) ため、横長 800×650 では盤面上端は y≈103.8 (変更前は中央寄せで y=85、プレート底面〜画面下端は約 34.8px → 16px)。水面・ブロック・エフェクト・Next パネルは盤面にアンカーされ一体で追従する。バトルは `BattleScene` が同じアンカーを使い、P1/P2 ラベルは盤面上端の 28px 上に追従する。
- **縦持ち 1 人用レイアウト**: ウィンドウが縦長でシングルプレイ中のときだけ、ビューが縦フレーム 420×740 (`PORTRAIT_VIEW_W` × `PORTRAIT_VIEW_H`) になり、`singleLayout('portrait', ...)` が盤面 + Next パネル (コンテンツ幅 292px) を中央寄せ + 下端アンカーで配置する (盤面左上 = (64, 約 193.8)、Next パネルはその右 12px)。レターボックス縮小ではないため盤面は等倍でプレイできる。バトルは縦長ウィンドウでも従来の横長ビュー (800×650) のまま表示する (バトルの縦レイアウトは対象外)。タイトルは #75 時点では横長ビューのままだったが、#85 で portrait 対象になった (設定画面も同様。詳細は直後の #85 節)。リザルトも #75 / #85 時点では対象外だったが、#97 で portrait 対象になった (詳細は直後の #85 / #97 節)。切り替えは `main.ts` の `refreshLayout()` がリサイズ / シーン遷移のたびにビュー寸法・`SceneManager.setViewport()`・背景プレート・シングル盤面位置に加え、タイトル / 設定 / リザルトシーンの再配置 (`applyLayout`) も再計算するだけで、GameState には触らない (左上の戻るボタンはビュー左上固定のため再配置不要で、可視切り替えだけを `setActiveScene` が行う)。
- **縦持ちタイトル / 設定 / リザルトレイアウト (Issue #85 / #97 / #99)**: #85 の追加スコープでタイトル画面と設定画面が portrait 対象になり、#97 でリザルト画面も portrait 対象になった。#99 ではタイトル / 設定をリザルトと同じ全面表示＋オーバーレイ単一機構へ寄せ、モード別固定フレームから「実際のビュー寸法を受け取ってアンカー配置を返す」方式へ移行した (下記)。portrait レイアウトを持つシーンは title / single / options / result の 4 つで、battle のみ縦長ウィンドウでも横長ビュー (レターボックス) のまま (バトルの縦レイアウトは対象外)。シーン別モード表は次の通り (`layoutModeForScene` が純粋関数として決定する)。この表の寸法はタイトル / 設定では `applyLayout` へ渡すビュー寸法そのものでもある。

  | シーン | 横長ウィンドウ | 縦長ウィンドウ |
  |---|---|---|
  | title | landscape (800×650) | portrait (420×740) |
  | single | landscape (800×650) | portrait (420×740) |
  | battle | landscape (800×650) | landscape (800×650、レターボックス) |
  | result | landscape (800×650) | portrait (420×740) |
  | options | landscape (800×650) | portrait (420×740) |

  タイトル / 設定の配置は `layout.ts` の純粋関数 (`titleLayout(viewW, viewH)` / `optionsLayout(viewW, viewH)`、シーン中心原点の座標を返す) が決める (Issue #99)。両関数は受け取ったビュー寸法のアスペクトから構図 (縦長 = portrait) を導出し、各配置をビュー寸法へのアンカー式で返す: タイトルはロゴ組が上端アンカー (jpLabel は上端から portrait 52 / landscape 73px、logo はその 60px 下、水面ラインはさらに 46px 下)、ヒーローが中心アンカー (中心オフセット・表示高さは構図ごとの定数)、メニュー先頭がヒーロー下端アンカー (portrait 50 / landscape 10px 下)。設定は見出しが見出し位置のアンカー、サウンド行・言語行は下端アンカーの右下スタック (言語行は下端から 28px、サウンド行はその portrait 80 / landscape 64px 上)、もどる行は左上アンカーである (Issue #183 の言語行追加、Issue #224 の全面化)。リザルトの配置は従来通り `resultLayout(mode)` が決める。`TitleScene.applyLayout(viewW, viewH)` / `OptionsScene.applyLayout(viewW, viewH)` / `ResultScene.applyLayout(mode)` が表示オブジェクトへ反映するだけにする。`refreshLayout()` はアクティブシーンのモードでビュー寸法を決めるのに加え、タイトル / 設定には各シーン自身のゲーティング (`layoutModeForScene`) で求めたモードのビュー寸法 (`viewSizeForMode`) を、リザルトにはモードを毎回適用する (シーンごとに独立、状態は持たず配置だけ再計算)。Issue #150 以降、リザルト表示中のビュー寸法とリザルトへ適用するモードは土台シーン基準 (`layoutSceneKeyForResult`) で決める。全面写真はタイトル / 設定が自ビューの寸法で cover 計算し直すため、縦フレームでもフレーム全体を覆う (cover スケール計算は純粋関数 `coverScaleForView` に共通化)。リザルトは全面写真をシーン自身では持たず、シングルプレイと同じくステージの backdrop (環境プレート + 月明かり) を背景に使う。backdrop は `refreshLayout()` がビュー寸法へ cover し直すため、縦フレームでもフレーム全体を覆う。リザルトの portrait 構図は横長構図の縮小・中央寄せではなく、420×740 フレーム全体に見出し (y=-220)・スコア (y=-140) を縦に広げて配置し、操作行は右下に置く (Issue #224 で右下化、Issue #226 で全行が枠なし文字行の均一スタックになった: `resultLayout` は最下行の下端 `rowsBottomY` と行ピッチ 48px を返し、各行の中心は `resultRowCenterY` が行数から逆算する。棋譜行なしの場合の先頭行中心は portrait 270 / landscape 225、右端は `rowsRightX`)。シングル / バトルとも同じ `ResultScene` を使う。Issue #150 以降、リザルト表示中のレイアウトモードは `'result'` 基準ではなく土台のゲーム画面基準で決める (`layoutSceneKeyForResult`、下記「リザルトオーバーレイと盤面凍結 (Issue #150)」参照): 土台がシングルなら従来通り portrait 対象で上記の構図になり、土台がバトルなら縦長ウィンドウでも横長ビューの構図で両盤面の上に重なる (バトル盤面は横長ビューでしか収まらないため)。入力猶予期間 (`RESULT_INPUT_GRACE_MS`、Issue #83) や Enter / クリック / タップの再試行経路は再配置では変更しない。

### スコア表示 (Issue #109)

スコア表示は Issue #83 で付けた右上の plain text (`SCORE: {score}`、Inter 24px) を廃止し、机上のニキシー管表示器を模した `src/scenes/NixieScoreDisplay.ts` に置き換えた。数字はフォントではなく生成アートワークのスプライト合成 (数字 0〜9 / `+` / `:` / `.` のグリフ全 13 点のみ、生成は純黒背景 → PIL で輝度を alpha に変換し管ごとに切り分けて 96×144 の共通キャンバスへ統一。生成スクリプトは `tools/make-nixie-assets.py`)。台座写真とユニット背後の影は Issue #241 で撤去し、グリフが背景の上に直接光る (ユニットの高さは小表示行の下端まで)。読み込みは `src/assets/nixie.ts` の `loadNixieTextures()` がプレート / エフェクトと同じパターンで担い、`main.ts` の bootstrap で await する。数字テクスチャ 10 点のうち 1 点でも欠けたら、そのユニットは従来の Inter plain text 表示へフォールバックする (装飾レイヤーの契約: 表示の失敗でゲームは壊れない)。`+` / `:` の欠けではフォールバックせずアートワーク表示のままで、欠けた記号はスロット幅を保持したまま描画を省く。

- **3 つの表示**: 合計スコア (大きい管、6 桁 0 埋め。桁を超えたら切り捨てず管を増やす)、差分 (最新の消去・連鎖の加点を `+N` で小さい管に出す。0 埋めしないのが規則)、経過時間 (小さい管、正典形式 `M:SS.mmm`: 分は 0 埋めなし・上限なし、秒 2 桁、ミリ秒 3 桁)。整形・差分の表示窓・ユニット寸法はすべて `src/game/scoreDisplay.ts` の純粋関数で、時刻は引数注入のためテストで全挙動を固定できる。桁・0 埋めの規則と根拠は Issue #236 で一本化した (DESIGN.md の Nixie 節「Digit and zero-padding rules」参照)。リザルト情報ブロックも同じ整形関数を使い、`src/game/mode.ts` の `formatElapsedMs` は scoreDisplay.ts の正典への再エクスポートである。
- **差分の表示窓**: 加点から 3 秒間 (`DELTA_VISIBLE_MS`) 表示し、窓の内側で次の加点が来たら合算して窓をその時点から張り直す (連鎖の各段が個別に点滅せず、連鎖全体の加点として読める)。入り際 120ms でフェードイン、末尾 600ms でフェードアウトする。加点の値は `scoreGainForClear` (上記「消去・連鎖ロジック」参照) で実加点と一本化している。
- **経過時間の時計**: 開始点は `GameScene.initWithState` / `BattleScene.initWithStates` で、リスタート (再初期化) で 0 に戻る。スコアアタックでは復元した局面でも表示器の内部時計は 0 から始まる (時刻はシーン層のランタイム状態として持ち、表示に使う経過時間は `GameState` には依存しない)。例外はタイムアタック (Issue #108、Issue #148 でも維持): `GameState.elapsedMs` が正典であり、表示器は `setElapsedMs` でその値に同期されるため、復元したランは保存時点の経過時間から表示される (バトルの共有表示は両盤面の `elapsedMs` の最大値に同期する)。進むのはプレイ中 (`status === 'playing'`、バトルは勝敗が未確定 (`!settled`) でどちらか一方が playing) のフレーム時間だけであり、ポーズ中は止まる。差分のフェード判定用の内部時計は常時進む。
- **表示レイアウトとゲームモードの分離 (Issue #148)**: シングルの表示器はゲームモードによらず常に `full` (スコア + 差分 + 経過時間) である。Issue #108 ではタイムアタック時に `time` モード (経過時間のみ) へ切り替えていたが、タイムアタックがスコアも付くお題ゲームそのものになったため廃止した (表示器の生成時から `full` 固定で、載せ替えは無い)。上記の時刻駆動 (タイムアタックは `state.elapsedMs` 同期、内部時計は進めない) は表示レイアウトとは独立に維持する。
- **配置**: シングルは盤面上端より上の帯に吊るし、帯に収まるフィットスケール (`layout.ts` の `scoreDisplayFitScale`、`min(1, 帯 / 自然高さ)`: Issue #241 の台座撤去で自然高さ 71px となり、横長・縦持ちとも 1.0) を掛ける。バトルは表示器のモードを分ける: 各プレイヤー用は `score` モード (スコア + 差分のみ) を 0.62 倍 (`BATTLE_NIXIE_SCALE`) で自盤面の真上に右寄せし、ユニット下端 (= 小表示行の下端) にプレイヤー色のアクセント帯 (P1 `#10b981` / P2 `#f59e0b`) を引く。バトルのコンパクトユニットでもスコアが 7 桁になると行は右端アンカーのまま左へ伸び、ユニットの左端から ≈14px はみ出す (ユニット幅は変わらない。full ユニットで公認されたのと同じ成長方向)。経過時間は `time` モードの共有ユニット 1 つを 0.8 倍 (`BATTLE_NIXIE_TIME_SCALE`) で上端中央に置く (配置は純粋関数 `battleNixieLayout`)。
- **手数メーター (Issue #176)**: 手数の単一の真実は `PlayerBoard.movesUsed` (Issue #169 の問題ロジックが使っていたカウンタ) で、`recordLockedMove()` が成功したロックのたびに 1 回だけ加算する (ロック no-op は数えない)。値は直列化可能な `GameState.moves?: number` へ書き戻され、codec が v3 形式の任意項目として検証・復元する (形式バージョンは据え置き、無い旧セーブは 0 扱い) ため、復元したランは保存時点の手数から続く。表示の配線はロック観測コールバックが担う: `recordLockedMove()` は `onPieceLocked` より前に済んでいるため、`GameScene` / `BattleScene` がそのコールバック内で表示器の `setMoves(board.getMovesUsed(), limit)` を呼ぶと、手数は数えたロックの瞬間に進む (あわせて毎フレームの追従でも同じ値を渡し、復元・初期化などロック観測を通らない経路でも表示が単一の真実に一致する)。整形は `scoreDisplay.ts` の純粋関数 `formatMovesDigits` (素の手数は 3 桁 0 埋めで切り捨てず伸ばす、`scoreWithinMoves` 問題のときだけ上限付きで `現在/上限`、現在手数は上限の桁数へ 0 埋めする — Issue #236) と、スロット幅へ収める `nixieRowFitScale` が担う。配置は `nixieUnitLayout` の `movesRow` / `movesAvailableWidth` (full はスコア行左端の空き、score は小表示行の右端) で、ユニット寸法は Issue #109 から不変。

### 空中フェーズ (Issue #71)

スポーンしたブロックは即座には落ちず、空中フェーズから始まる。

- **長さ**: 単一定数 `AIR_PHASE_MS = 2000` (ms、`src/game/spawn.ts` に export)。空中フェーズ中は水中物理を適用せず、`fallingBlock.row` は `SPAWN_ROW` に留まる (描画側の sine 揺れは従来通り)。左右移動 (`tryMove`) は有効で、列を選び直し続けることができる。
- **終了**: タイマー満了で落下フェーズへ遷移し、以後は現行通り `stepUnderwaterPhysics` → `enteredWater` で着水スプラッシュ → `findLandingRow` で着地。Issue #84 で追加したハードドロップ (`tryHardDrop`) は空中フェーズを終了し、そのまま直接着地する。↓ (ソフトドロップ開始 `startFastFall`) は Issue #174 以降、着水前は無効なため空中フェーズを終了しない (かつては即時終了していたが、誤爆防止のため廃止)。
- **フレーム単位の消費**: 満了したフレームは丸ごと空中フェーズとして消費される (そのフレームでは落下は始まらない) ため、実効ホバー時間は `AIR_PHASE_MS` + 最大 1 フレームになる (AIR-03 テストで固定済みの意味論)。
- **タイマーの保持場所**: `PlayerBoard.airPhaseRemainingMs` (GameState には持たせない)。`update` は `status='playing'` かつ非連鎖時のみ物理・タイマーを進めるため、ポーズ中・連鎖中は自然に止まる。
- **復元**: gameStateCodec の形式は変えない。復元・初期化 (`initWithState`) 時、fallingBlock が `row <= SPAWN_ROW` なら空中フェーズ (タイマーは全量 `AIR_PHASE_MS` にリセット = 安全側)、水中 (`row > SPAWN_ROW`) なら落下フェーズ (タイマー 0) として導出する。なお Issue #75 で `SPAWN_ROW` が -1 → -2 に変わったため、導出式は不変でも境界値の変化で分類が変わる: #75 以前のセーブで空中ホバー中だった `fallingBlock.row = -1` は、従来は空中フェーズとして復元されたが、新コードでは落下フェーズとして再開される (形式バージョンは据え置きで受理される)。

### はみ出しセルと水面 gameover (Issue #71、一般化は Issue #110)

- **着地**: `findLandingRow` は満杯列 (最上段 row 0 が占有) ではみ出し側の着地行 (負) を返す。Issue #149 で着地走査がピースの現在位置より下の障害物だけを見るようになっても、ピースより上のセルは障害物にならないためこの負の着地行は従来通り保たれる (ピースのセル範囲内に固定セルがある「めり込み」局面では最上セルを障害物とする防御分岐が同じ意味論を保つ。下記「多セルピースと回転」の「移動・着地の一般化」参照)。`lockFallingBlock` は盤面に収まるセルを盤面へ、row < 0 のセルを `GameState.overflowCells` (`{ value, col, row }` のリスト、row <= -1) へ固定し、盤面の占有セルへ上書きすることは二度とない (旧仕様の「0 を返して上書き」は廃止。これにより #70 の上書き着地経路は解消)。Issue #110 以前は単一の `overflowBlock` (`{ value, col }`) だったが、多セルピースでは複数セルが同時にはみ出し、同列に積み重なることもあるためリストへ一般化した。固定は全セル一括で、`lockFallingBlock` は事前検証で 1 セルでも固定先が塞がっていれば (盤面の占有セル・既存はみ出しとの重複・範囲外) 1 セルも置かずピース自体が固定されない (全-or-無しの防御的 no-op、従来の lock no-op の一般化。部分固定でセルの値を失うことはしない)。
- **位置キー**: 盤面セルのキーは従来通り `row * cols + col` (>= 0)。はみ出しセルのキーは `overflowPositionKey(col, row) = -1 - ((-row - 1) * 1024 + col)` で、(col, row) ごとに一意な負数になる (`isOverflowPositionKey` / `decodeOverflowPositionKey` が対)。`clearCells` はこのキーで盤面セルとはみ出しセルを区別して除去する。
- **連鎖参加**: `findClearablePositions` ははみ出しセルを自列の縦セグメントでのみ row 0 側と連続として扱う (行順に並べ、盤面との間に空きがあれば別セグメント)。例: 上 2 + 下 5 = 7 で両方消える。横セグメントにははみ出しセルを含めない。`countSevens` もはみ出しセルの 7 を全て数える。
- **重力**: `applyGravity` / `applyGravityStep` ははみ出しセルを自列の行座標 (負) にある値として詰め直しに参加させる。連鎖で自列の下が消えれば行順のまま盤面内へ沈み込み、列が満杯のままなら残る。`runChain` 内では `applyGravityStep` (Issue #107) が同じ詰め直しを 1 セルずつ進めるため、はみ出しの沈み込みも 1 ステップに 1 セルずつ進み、最終盤面は一括適用と一致する。
- **gameover 判定**: 終端 status の確定は従来通り `PlayerBoard.startChainSequence` の runChain 継続内でのみ行う (BattleScene の settled 先着不変条件が依存)。順序は 水面ルール (はみ出しセルが 1 つでも残っていれば gameover) → 次スポーン (Issue #83 で cleared 判定を撤去し一本化)。シングル / バトル共通で、BattleScene の `onGameOver` も新ルールで発火する。
- **描画**: `BoardRenderer` がはみ出しセルを積みブロックと同じバネ補間で各行 (row × cellSize) に描く。消去時は `notifyCleared` がはみ出しキーから該当セルのゴーストを生成する (泡は盤面外キーを復元できないため BoardEffects 側では出さない)。はみ出し着地では着水スプラッシュ (`onLand`) は出さない (水面より上で水に触れていないため)。
- **セーブ形式**: `overflowCells` は gameStateCodec が任意項目として検証・復元する (無ければ「はみ出し無し」)。Issue #110 で形式バージョンを 3 に上げ、v2 の単一 `overflowBlock` は読み込み時に row -1 のはみ出しセルへ移行する。
- **連鎖途中でセーブされたはみ出しの復元セマンティクス (現状仕様)**: 連鎖の途中でセーブされ復元されたはみ出しセルは、それを生んだ連鎖の確定判定 (沈み込み・消去・水面ルールでの gameover 判定) を受けないまま持ち越され、次のブロックの連鎖が終了した時点で水面ルールにより判定される (その連鎖で自列の下が消えて沈み込めば解消し、残っていれば gameover)。また、連鎖ステップ内の `clearCells` 後・重力適用前 (Issue #107 以降は `applyGravityStep` の段階適用の途中を含む) の窓でセーブされた場合は、自列に空きがあってもはみ出しが row -1 に浮いたまま描画される期間が生じ得る (重力は次ブロックの連鎖で消去ステップが実際に回る場合に限って適用される。その連鎖で消去が無ければ重力は適用されず、はみ出しはそのまま残り、連鎖終了後の水面ルール判定を受ける)。いずれの場合もソフトロックにはならない: 次ブロックは通常通りスポーンされ、ゲームは進行する。

### 多セルピースと回転 (Issue #110)

- **ピースモデル** (`src/game/piece.ts`): `FallingBlock` はアンカー (`col` / `row` / `velocity` / `value` = アンカーセルの値) に加え、セル集合 `cells: { value, dCol, dRow }[]` (アンカーからの相対オフセット) を持つ。`cells` を持たない `fallingBlock` は 1 セルピースとして解釈する (`fallingCells()` が単一アンカーセルへフォールバックする)。形は `PieceShape` (single / domino / l / j / straight) で、既定の向きのオフセット表 `SHAPE_CELL_OFFSETS` と出現率 `PIECE_SHAPE_WEIGHTS` (single 50% / domino 20% / 3 セル各 10%) は `piece.ts` の定数が唯一の定義場所。`generatePiece(rng)` が形を抽選し、セルごとに `generateBlockValue(rng)` で値を引く。
- **移動・着地の一般化** (`src/game/board.ts`): `canMoveFallingTo` は全セルを対象列で検証する (行は従来通り floor / ceil の両方)。`findLandingRow` はピースが跨ぐ列ごとに「その列で一番下のセル」が当たる位置を求め、最小の (= 最初に接する) アンカー行を返す。障害物はピースの現在位置より下だけを探す (Issue #149): その列で最も上のピースセルの現在行 (切り上げ) から下向きに走査し、最初に見つかる固定セルか盤面の底が障害物になるため、張り出しの下の空洞へ横から滑り込んだピースは空洞の底に着地できる (旧仕様は列の最上セルを無条件に障害物としていたため、空洞に入ったピースが現在位置より上のスタック最上部へワープして固定されていた)。唯一の例外はピースのセル範囲内に固定セルがある「めり込み」局面 (手作業で構築・復元された局面等、通常プレイでは到達不能) で、その列では最上セルを障害物とする旧来の挙動を防御的に残す。`lockFallingBlock` はセルごとに盤面 / はみ出しへ振り分ける (上記「はみ出しセル」参照)。
- **回転** (`rotateFallingBlock(state, direction, options?)`、`src/game/piece.ts` の純粋関数): オフセットをアンカー中心に 90° 回転 (CW: `(dCol, dRow) → (-dRow, dCol)`)。全セルが列範囲内・盤面行未満で、確定済みセルと重ならなければ成立。水面より上 (row < 0) は盤面セルとの重なり判定の対象外 (保留お邪魔との干渉は例外、下記 Issue #145 参照)。不成立ならアンカー列キック `[0, -1, +1]` の順に試し、全滅なら state を変えずに失敗を返す。入力はキーボード Z (左) / X (右) とタッチの 2 本指ジェスチャ (ひねり = 累積 ±45°、2 本指ドラッグ = 重心の水平移動 累積 ±50px、Issue #142。いずれも `src/input/TouchManager.ts`、詳細は下記「2 本指回転とバトルの領域分割」参照)。空中フェーズでも回転でき、タイマーはリセットされない。Issue #141 で、可否は回転後の最終配置のみで判定すること (掃引経路は判定しない) を明記し、描画側に 100ms の回転アニメーションを追加した (下記「ロックディレイと回転アニメーション」参照)。
- **物理・描画**: 水中物理は従来通りアンカー (`row` / `velocity`) だけを進める。着水判定 (`enteredWater`) はピースの一番下のセルの行で判定する。`BoardRenderer` は落下ピースの全セルをはみ出しセルと同様にガラスブロック + 数字で描き、着地セルの visual はピース全体が rigid に沈み込むようアンカーの補間状態からセルごとの差分を足して引き継ぐ。テキストプールは実際の描画数 (占有盤面セル + はみ出し + 落下ピースのセル + 保留お邪魔) ちょうどまで拡張される。
- **バトル**: 両プレイヤーとも同じスポーン経路 (`spawnNextBlock`) でピースを引く。本 Issue 時点では P2 は自動落下のみで回転コマンドは発行されなかったが、Issue #142 / #144 でバトルタッチが画面中央のテリトリー分割になったため、P2 テリトリーの 2 本指ジェスチャは P2 盤面へ回転コマンドを送る。Issue #49 でキーボードも両プレイヤー対応になった (P1 = WASD + QE、P2 = 矢印キー + `,` / `.` (Shift 併用の `<` / `>` も同じ)、KeyboardManager のバトル専用チャンネル経由)。保留お邪魔は従来通り 1 セルずつ盤面へ落ち、確定したセルは通常セルとして扱われる (保留中は着地・連鎖・水面の各判定に参加しない)。

### 空中回転の検証拡張 (Issue #145)

空中フェーズでも回転できることは従来通り end-to-end で成立していた (入力経路・`PlayerBoard.tryRotate` のガード・回転不変の天井クランプに塞ぎは無かった) ため、本 Issue の変更は回転の純粋検証 (`canPlaceCells` / `rotateFallingBlock`、`src/game/piece.ts`) への 2 つの追加条件と、その前提となる保留お邪魔のモデル化である。追加条件はいずれも全キック候補に同じく適用される。

- **保留お邪魔干渉**: 回転後のセルが保留中のお邪魔の占有位置と重なる回転は不可。占有位置は `pendingGarbagePositions(state)` が導出する (index i → `col = i % cols`、`row = -1 - floor(i / cols)`、すなわち row -1 を左から埋め、列数を超えた分は 1 段ずつ上へ折り返す — `BoardRenderer` の描画規則と同一)。行の扱いは盤面衝突と同じく float 行の floor / ceil 両方で見る。保留が無ければこの検査は無条件に通るため、シングル等の挙動は不変。
- **空中フェーズの沈水ルール**: `rotateFallingBlock` は第 3 引数 `RotationValidationOptions { inAirPhase?: boolean }` を取る。フェーズの所有者は `PlayerBoard` (`airPhaseRemainingMs`) で、純粋関数はタイマーを持たないため `tryRotate` が `inAirPhase: airPhaseRemainingMs > 0` を明示的に渡す (未指定は落下フェーズ扱いで従来の呼び出しは不変)。`inAirPhase` が true のとき、いずれかのセルの float 行が `-0.5` を超える (セル中心 `rowFloat + 0.5` が水面 board y=0 より下になる) 姿勢は不可。閾値は着水判定の `WATER_ENTRY_ROW = -0.5` (`src/game/spawn.ts`) と同値で、循環 import を避けるため `piece.ts` 側に同値定数として置く。落下フェーズでは本ルールは適用せず、通常の入水は従来通り。非対称性がある: ストレートのスポーン (アンカー行 -2) では CW の縦下向きは最下セルが row 0 (中心 +0.5) に届いて不可だが、CCW の縦上向きは沈まないため可。
- **保留お邪魔のモデル側の置き場**: 検証が読む単一の参照元は `GameState.pendingGarbage?: BlockValue[]` (受け取り順の値だけのプレーンな配列)。運用上のキューは従来通り `PlayerBoard` が保持し (`pendingGarbageIn` + settle 残分 `settleRemaining`)、`PlayerBoard.syncPendingGarbage()` が合算キューを、従来の表示同期と同じタイミング (初期化・毎フレームの `update`・settle 中・`garbageReceived` 時) で `state.pendingGarbage` と `BoardRenderer` の両方へ書き戻す。空のときはフィールド自体を持たせない (`overflowCells` と同じ往復同一性の慣例)。`initWithState` は state が保持分を持っていればそれを運用キューの初期値として引き継ぐ。`BoardRenderer` が `setPendingGarbage` で受け取るコピーは表示専用で、判定には使わない。
- **セーブ形式**: 形式バージョンは上げず、`pendingGarbage` は gameStateCodec が任意項目として検証・復元する。無い場合は「保留なし」、非空のときだけ復元結果に含める。不正な要素があれば全体を棄却し、長さが `cols * rows` を超える場合も全体を棄却する (`overflowCells` と同じ上限)。明示的な null はラン設定フィールドと同じく不正値として棄却する (はみ出し系フィールドの null = 「無し」とは扱いが異なる)。

### ロックディレイと回転アニメーション (Issue #141)

着地の即時固定を廃止し、テトリス式のロックディレイと、それに伴う回転の判定・アニメーションの整理を行った。計算は純粋モジュール 2 本 (`src/game/lockDelay.ts` / `src/game/rotationAnimation.ts`) に寄せ、ランタイム状態は `PlayerBoard` が保持する (GameState には持たせない)。

- **純粋モジュール `lockDelay.ts`**: 定数 `LOCK_DELAY_MS = 500` と、GameState と「残り時間 (プリミティブ)」だけに依存する純粋関数群。`isPieceGrounded(state)` は従来の即時固定パスと同一の判定 (`findLandingRow` が求まり、アンカー行が着地行以上) で接地を判定する (水中物理で row が振動して一時的に着地行を下回れば「浮いた」扱い)。`stepLockDelay(state, remainingMs, deltaMs)` がタイマーの始動 (`justGrounded`、猶予は着地ステップから数えるため始動ステップの `deltaMs` も残りから引く)・進行・満了 (`expired`)・浮上時のキャンセルを返し、`refreshLockDelayOnAction(state, remainingMs)` が接地中の成功した移動・回転後の値 (接地したままなら全量リセット = 上限なし、支えを失えば null = キャンセル) を返す。負・非有限の `deltaMs` は 0 として扱う防御を含む。
- **タイマーの保持場所**: `PlayerBoard` のランタイム状態 `lockDelayRemainingMs` / `lockDelayBlock` (対象ブロック参照) / `lockDelayClickPending` (復元時の着地フィードバック未発火フラグ)。空中フェーズタイマー `airPhaseRemainingMs` と同じ扱いで、**GameState には持たせない**ため gameStateCodec の形式は不変。対象ブロック参照への束縛は fast-fall (Issue #105) と同じ考え方で、ブロックが差し替わったら update 側の照合で持ち越しを解除し、スポーン継続・初期化・破棄でも `clearLockDelay()` する。タイマーの進行は `update` 内 (`status='playing'` かつ非連鎖時のみ進む経路) でのみ行うため、**ポーズ中はタイマーも自然に止まる**。
- **着地 (touchdown) と固定 (lock) の分離**: 着地したフレームではピースを着地行に静止させ (row = 着地行、velocity = 0。猶予中にめり込んだり速度を溜め込んだりしない)、**着地音 (`block-land`) と着地演出 (`BoardEffects.onLand`) は固定時から着地時へ移した**。これは Issue #71 レビュー N3 の旧規則 (実際に固定できた場合にだけ出す) からの意図的な変更で、クリック音は接地のフィードバックであり、固定の成否 (はみ出し重複での lock no-op 等) を待つと猶予ぶん遅れて不自然になるため。はみ出し着地で `onLand` (着水スプラッシュ) を出さない規則は従来通り。あわせて **fast-fall の解除点も固定時から着地時へ移した** (猶予中に速度下限を持ち越さないため)。
- **満了と固定**: タイマーが尽き、かつ着地したままなら、従来の固定パスそのまま (`lockFallingBlock(state)` → `startChainSequence()`) へ進む。連鎖・着水/水面判定の at-lock 意味論は変えない。**ハードドロップはディレイを経由しない**: `tryHardDrop` はタイマーが回っていても破棄 (`clearLockDelay()`) して即固定する。lock が no-op だった場合 (はみ出し位置の重複) はタイマーを捨てず、尽きた状態 (残り 0) のまま対象ブロックへの束縛ごと保持する: 連鎖で既存はみ出しが沈んで救済されても、ピースは支えを失っていないため着地音は二度鳴らず、全量の再ディレイも無く、次の update で固定が即再試行される。
- **復元 (`lockDelayOnRestore`)**: `initWithState` は純粋関数 `lockDelayOnRestore(state)` でタイマーを導出し直す。着地済みのピースは残り時間が分からないため全量 (`LOCK_DELAY_MS`) で再開する (即固定しない安全側、空中フェーズ復元の Issue #71 方針と同じ)。浮いている / ピースが無ければ null。この場合タイマーは始動済みの状態で復元されるため `stepLockDelay` の `justGrounded` が立たず、そのままだと着地音・着地演出が永久に発火しない。そこで `lockDelayClickPending` フラグを対で立て、最初の接地 update で着地フィードバックを 1 回だけ発火させる (浮いてタイマーがキャンセルされた場合はフラグも捨てる)。
- **結果のみで判定する回転**: `rotateFallingBlock` (`src/game/piece.ts`) の可否判定は回転後の最終セル配置 (`canPlaceCells`) に対してだけ行い、回転途中の掃引経路 (中間姿勢) は一切衝突判定しない (監査で確認し、`piece.ts` の JSDoc に明記)。キックは従来通りアンカー列 `[0, -1, +1]`。論理回転は入力の瞬間に即時確定する。
- **回転アニメーション (描画専用、`rotationAnimation.ts` + `BoardRenderer`)**: 定数 `ROTATION_ANIMATION_MS = 100`。論理回転は即時適用済みのため、描画側は入力イベントを知らずに済むよう、セル集合の変化から回転を検知する純粋関数 `detectRotationQuarterTurns(prevCells, nextCells)` (1/4 回転単位の符号付き回転数を返す。`rotateCells` の 1 回転・2 回転と完全一致するときだけ検知し、それ以外の変化 = スポーン・固定・差し替えでは null。描画間に 2 回転が入った 180° 変化も +2 として検知するため、見かけの角度は -180° から補間が始まり跳ばない) を使う。`BoardRenderer` の `FallingVisual` が前回 draw のセル集合 (`prevCells`) と補間状態 (`rotFromDeg` / `rotStartMs`) を保持し、回転が検知されたら相対角を旧向き (∓90°) から 0° へ `rotationVisualAngleDeg` (easeOutCubic) で補間しながら、各セルの描画オフセットを `rotateOffsetByDeg` でアンカーまわりに回して描く。連続回転 (逆向きを含む) では現在の見かけ相対角を求め、そこへ新しい回転ぶんの角度 (-90° × 回転数) を加えた角度から再始動するため、見かけの角度は決して跳ばない。横移動は論理位置 (col) が即時適用されアンカーのバネ追随がそのまま反映される (補間はセルオフセットだけに掛かるため移動と干渉しない)。1 セルピースはセル集合が変わらないため検知されず、従来通り回転して見えない (コードパスは形状によらず一様)。アニメーションは描画専用で、論理状態・衝突判定へは一切干渉しない。
- **バトルへの影響**: 固定が `LOCK_DELAY_MS` ぶん遅れるだけで、連鎖シーケンス内のターン境界の規則は不変。お邪魔の settle / 送信は従来通り固定後の連鎖シーケンス内でのみ起きるため、ディレイの窓の間は連鎖も送信も settle も起きず、届いたお邪魔は受け側の保留に留まる。各盤面のディレイは独立に進む。

### 重力 settle の描画連続性 (Issue #164)

ロック直後の settle (Issue #143、`applyLockedCellsGravityStep`) と消去後の連鎖重力 (Issue #107、`applyGravityStep`) は論理的には 50ms (`GRAVITY_STEP_DELAY_MS`) ごとに 1 セルずつセルを沈めるが、描画側の補間状態 (`CellVisual`) は論理位置をキーに保持されていたため、1 セル動くたびに旧位置の visual が破棄され、新位置では「目標の 14px 上・速度 0」から作り直されて描画がガクガクしていた。本 Issue は描画専用の引き継ぎを追加し、論理状態・判定・タイミングには一切触れていない。

- **純粋モジュール `gravityVisualTransfer.ts`**: `matchGravityVisualTransfers(prev, next, maxDropRows?)` が、前フレームと今フレームの列内セル並び (はみ出しセルは負の row で含む) から、順序保存・値一致の条件の下で対応数を最大化し、同数なら合計落下量が最小になる対応付けを返す。定数 `GRAVITY_VISUAL_TRANSFER_MAX_DROP_ROWS = 2` が引き継ぎを認める描画フレーム間の最大落下行数で (通常は 1 ステップ、2 は描画間隔が 50〜100 ms 程度空いた場合（長いフレーム/カクつき）の余裕)、これを超えるジャンプは同一ブロックとみなさず従来の生成挙動 (目標の 14px 上からバネで落ち着く) に委ねる。
- **スナップショットと移し替え (`BoardRenderer`)**: `BoardRenderer` は前回 draw 時点の列ごとの積みセル並びを `prevSettledColumns` に保持し、毎 draw の補間状態の掃除より先に、対応付いたセルの visual (描画位置と速度ごと) を新しい論理位置のキーへ移し替える。これにより既存の位置バネ (`SPRING_K = 210` / `SPRING_DAMPING = 0.82`、不変) がステップを跨いで連続し、複数ステップの沈み込みが 1 回の滑らかな落下として描かれ、最終セルへ正確に収束する。`setState` はスナップショットを破棄する (別盤面の対応付けを持ち込まない)。
- **引き継ぎの対象外 (従来経路のまま)**: 消去されたセルは `notifyCleared` が visual を破棄済みのため前側の候補から外れ、引き継がれることはない (ゴーストは従来通り `notifyCleared` だけが作る)。着地したピースのセルは前フレームのスナップショットに無いため対応付かず、`spawnCellVisual` の falling 引き継ぎ (Issue #68 / #110) が従来通り担う。初期配置・復元・手構築の差し替え (スナップショットが無い、または落下量が上限超) も従来の「14px 上から生成」になる。

### ガラスの実在感レイヤー (Issue #79)

描画のみの追加で、GameState・物理・ルールには触らない。係数と幾何はすべて純粋関数 + 名前付き定数に切り出し、共有描画経路 (`PlayerBoard` / `BeakerPlate`) でシングル (横長・縦持ち) / バトルに一貫適用する。

- **屈折**: `plates.ts` が読み込み時にゲーム盤面プレートへ Canvas `filter: blur(REFRACTION_BLUR_PX = 6)` を掛けた屈折用テクスチャを向き別に事前生成する (縦長は `game-room.jpg`、横長は `game-room-wide.jpg` から生成し、env 画像 `env-room.jpg` は生成元ではない。取得は `getRefractedGameTexture(orientation)` で、指定した向きのテクスチャが生成できていない場合はもう一方の向きへフォールバックし、両方とも無い場合は null。毎フレーム処理なし、例外・未対応時は null)。`filter` 対応の有無は `typeof ctx.filter !== 'string'` で検出する (プロパティの存在検出であり、プロパティを公開しつつ適用しない実装では鮮明なコピーが通ってしまうが、対象は通常の 2D canvas・出荷ブラウザで、その範囲では正しく機能する)。未対応環境 (Safari 17 以前等) では blur なしの鮮明なコピーを作らず null に落とす (鮮明なコピーをずらして重ねると屈折ではなく二重像になるため)。`BeakerPlate.setBackdropContext({ boardViewX, boardViewY, viewW, viewH })` が設定された場合のみ、`layout.ts` の純粋関数 `refractionSpritePlacement` (ステージ背景と同じ cover 変換 + `REFRACTION_OFFSET_X/Y_PX` = +3/+2) で配置した屈折スプライトと、水域マスク (`waterRegionFactor` から生成、変換は back のフェザーマスクと同一) を返す。`PlayerBoard.setBackdropContext` がパススルーし、スプライトを plate back の直前に差し込む。配線は `main.ts` の `placeSingleBoard()` (リサイズ毎、シングル横長・縦持ち)、`BattleScene.initWithStates` (battleLayout の p1/p2 原点)、`GameScene` 旧互換モードの `initWithState` (singleBoardPosition)。未配線の経路は屈折なしで従来通り動く。
- **接地影**: `PlayerBoard` の最背面に `BeakerPlate.getShadowSprite()` を置く。テクスチャは `plates.ts` の `getContactShadowTexture` (放射グラデーション、紺紫系 `rgb(10,8,28)`、共有 1 枚)、矩形は `layout.ts` の純粋関数 `contactShadowRect` (プレート底面を中心線、幅 = プレート幅 × `CONTACT_SHADOW_WIDTH_RATIO`、高さ `CONTACT_SHADOW_HEIGHT_PX`)、alpha は `CONTACT_SHADOW_ALPHA`。タイトル画面のヒーロービーカーは `BeakerPlate` を使わないため対象外。
- **厚い底ガラス**: `BeakerPlate.getBaseGlassSprite()` を plate back の直後 (ブロック・コースティクスより前) に重ねる。係数は `plates.ts` の純粋関数 `baseGlassFactor(v)` (バンド開始 = `BEAKER_INNER.bottom` − `BASE_GLASS_RISE_RATIO`、v=1 で 1 の smoothstep)、テクスチャは `getBaseGlassTexture` (2D テクスチャに `baseGlassAlpha(u, v)` を画素ごとに焼き込み、alpha = factor × `BASE_GLASS_MAX_ALPHA` × `baseGlassEdgeFactor` — 左右・下端にフェザーマスクと同じ 12% の縁フェードを含むため、無マスクで重ねても帯の矩形の縁が見えない)。
- **ブロック内部の透過**: `glassBlock.ts` の本体 α 停止点を名前付き定数 `GLASS_BODY_ALPHA_TOP/MID/BOTTOM` (0.50/0.44/0.60) に切り出し一段下げた。数字レイヤーと表面層は不変。
- **積層順 (PlayerBoard 内)**: 接地影 → 屈折スプライト (+水域マスク) → ビーカー写真 (+フェザーマスク) → 底ガラス帯 → BeakerFrame back → BoardRenderer → 水面 → 泡 → 水滴 (Issue #82) → コースティクス → BeakerFrame front → 結露 (Issue #82) → Next。
- **監視点 (単一責務)**: `BeakerPlate` の保持スプライトは 7 種 (back / backMask / overlay / 屈折 / 屈折マスク / 接地影 / 底ガラス) になった。現状は凝集の範囲内で許容するが、次にプレート系レイヤーを足すときは別ホルダへの分離を検討する。

### 水面ラインの可読性 (Issue #71 の判断)

水面は `WaterSurface` が既に薄く低 alpha で描画している (DESIGN.md 公認の例外)。プレイ中に「ここから上がアウト」と読めるかについては、追加のベクター描画は行わないと判断した。理由: (1) はみ出しブロックと落下中ブロックは水面ラインの上に実際に描かれるため、ラインを跨ぐ/上に乗る見た目自体が境界のキューになる。(2) 落下ブロックは全て水面より上 (空中フェーズ) から現れるため、水面が「入ってはいけない側」の境界として繰り返し提示される。(3) これ以上のマーカーや帯は写真プレートと競合し、DESIGN.md の「コードは単純形状だけを描く」原則と最小キューの方針に反する。

## 入力 (Issue #20)

親 Issue #10 のタッチ方針 (kako-jun 明示): **バーチャルパッドは採用しない**。画面エリアに意味を持たせる。

### キーボード (`KeyboardManager`)

| キー                          | コマンド      | 効果                                                                                                                                    |
| ----------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `←`                           | `left`        | `fallingBlock.col` を -1 (境界 + 衝突チェック後)                                                                                        |
| `→`                           | `right`       | `fallingBlock.col` を +1 (同上)                                                                                                         |
| `↓`                           | `dropStart` / `dropEnd` | keydown で `PlayerBoard.startFastFall()`、keyup で `endFastFall()`: ソフトドロップ (押している間だけ加速。下記「ソフトドロップ」参照、Issue #363) |
| `↑`                           | `hardDrop`    | `PlayerBoard.tryHardDrop()`: ハードドロップ (Issue #84 で新設。下記参照)                                                                |
| テンキー `4` / `1` / `7`      | `left`        | `e.code` の `Numpad4` / `Numpad1` / `Numpad7` (Issue #84 の空間マッピング。斜めは横成分が勝つ)                                          |
| テンキー `6` / `3` / `9`      | `right`       | `e.code` の `Numpad6` / `Numpad3` / `Numpad9`                                                                                           |
| テンキー `2`                  | `dropStart` / `dropEnd` | `e.code` の `Numpad2` (keydown / keyup の対、Issue #363)                                                                                  |
| テンキー `8`                  | `hardDrop`    | `e.code` の `Numpad8`                                                                                                                   |
| テンキー `5`                  | (無アクション) | `e.code` の `Numpad5` は中央 = 無アクション (`preventDefault` もしない)                                                                 |
| 数字キー `4` / `7`            | `left`        | 数字キー側の空間マッピング (Issue #84)                                                                                                  |
| 数字キー `6` / `9`            | `right`       | 同上                                                                                                                                    |
| 数字キー `8`                  | `hardDrop`    | 同上。数字キー `2` は `select2` と衝突するため割り当てなし、`1` / `2` / `3` はタイトル選択のまま、`5` は無アクション                   |
| `C` / `c`                     | `selectContinue` | タイトル画面で「つづきから」(Issue #133)。数字キーは 1〜3 が選択用、4 以降は空間マッピングに割当済みのため Continue の頭文字を使う。タイトル以外では無視される |
| `P` / `p`                     | `togglePause` | `playing` ↔ `paused` を切替 (`cleared` / `gameover` では無視)                                                                           |
| `R` / `r`                     | `restart`     | `RestartSource.build()` で現在のお題を再構築して `initWithState` (バトルでは `BattleRestartSource.build()` で両盤面分を再構築して `initWithStates`、Issue #87) |

テンキーは `e.key` では数字キーと区別できないため、`e.code` (`Numpad1`..`Numpad9`) を先に判定し、テンキーでなければ通常の `e.key` 判定へフォールスルーする。

未対応キーは `preventDefault` せずスルー。長押し連発は原則 OS のオートリピートに任せるが、`hardDrop` のリピート (`e.repeat`) は通知しない (Issue #129: 1 回の押下 = 現在のブロックへの 1 回の操作とし、リピートをそのまま通知すると、ブロック交代を跨いだリピートが次のブロックに届き、意図せず即着地してしまう)。ソフトドロップ (Issue #363) は keydown の初回だけ `dropStart`、keyup で `dropEnd` を通知する対コマンドであり、リピート keydown は新たな開始として扱わない。複数の ↓ 系キーを同時押しした場合は最後の 1 つを離した時点で `dropEnd` になる (押下中キーの集合で管理)。リピート時も `preventDefault` は従来通り行うため、キーを押し続けてもページはスクロールしない。左右移動など他のコマンドのリピートは従来通り通知する。

### タッチ (`TouchManager`)

`PointerEvent` を購読し、touchstart / mousedown を統一して扱う。通常コマンドの判定は `pointerup` 時 (開始位置で分類し、移動量は見ない。上下スワイプは Issue #363 で撤去し、ドラッグはタップ扱いに倒れる)。タップは 4 方向へ分類する: 上下は落下ブロックの矩形を基準にし (Issue #84)、左右はコンテナ (ビーカー) の中心を基準にする (Issue #144)。バトルでは画面中心を境界とするテリトリーごとに分類し、そのプレイヤーへ振り分ける (詳細は下記)。例外は長押しソフトドロップ (Issue #105、Issue #363 で唯一の速落とし経路) で、pointerdown 後の保持タイマー満了時に `dropStart`、ポインタ終了時に `dropEnd` を発火する (詳細は下記「ソフトドロップ」参照)。

| ジェスチャ                                       | コマンド   |
| ------------------------------------------------ | ---------- |
| タップ: 列ストリップ外かつコンテナ中心より左 (x < `area.centerPx`) | `left`     |
| タップ: 列ストリップ外かつコンテナ中心以上 (x >= `area.centerPx`) | `right`    |
| タップ: 列ストリップ内かつ矩形より上 (y < `rect.topPx`)    | `hardDrop` |
| タップ: 列ストリップ内かつ矩形より下 (y > `rect.bottomPx`) | (コマンドなし = 下ゾーン。長押しでのみ `dropStart`、Issue #363) |
| 長押し: 列ストリップ内かつ矩形より下を開始位置からほぼ動かず `dropHoldDelayMs` (既定 100ms) 以上押し続ける | `dropStart` (ポインタ終了で `dropEnd`) |
| タップ: 矩形内 (4 辺ちょうどを含む)              | (コマンドなし = 無移動) |
| 2 本指ひねり: 2 点間ベクトルの角度変化の累積が +45° 超 / -45° 未満 | `rotateRight` / `rotateLeft` (Issue #110) |
| 2 本指ドラッグ: 2 点の重心の水平移動の累積が +50px 超 / -50px 未満 | `rotateRight` / `rotateLeft` (Issue #142) |

- 左右判定は上下位置によらず、そのエリアのコンテナ中心 (`centerPx`) を基準にする (Issue #144)。上下ゾーンは列ストリップ内 (`startPx <= x <= endPx`) のみに存在し、ストリップ外のタップはブロックより上 / 下でも左右移動になる (斜めタップでの上下誤爆防止)。
- ドラッグ (縦・横を問わず) はタップ扱いに倒れ、開始位置で上表の分類を行う。
- ポインタは pointerId ごとに全て独立に追跡する。同じテリトリーの 2 本目が押されると、その 2 本は単独分類をやめて 2 本指ジェスチャ (ひねり / ドラッグ) の判定へ移り、3 本目以降は同じテリトリー内では分類が抑止される。別のテリトリーのポインタは互いに影響せず、それぞれ独立に分類される (バトルの同時タップは両方とも発火する)。`pointercancel` でそのポインタの追跡を解除する。Issue #105 以降は window の `blur` と `detach()` でも全ポインタの追跡を打ち切り、長押し中なら先に `dropEnd` を発火する (加速が付いたまま残らないようにするため)。
- 長押し取り消しの移動量閾値は `TouchManagerOptions.holdCancelThresholdPx` で差し替え可能 (既定 50px。保持中に開始位置からこの値以上動くと長押し判定を取り消す)。長押し開始までの時間は `TouchManagerOptions.dropHoldDelayMs` で差し替え可能 (既定 100ms、Issue #105)。

#### タップ基準 provider (`TapSplitProvider`)

`TouchManager.setTapSplitProvider(provider, territoryCount?)` で、エリアごとの分類基準 (canvas CSS px 座標系の `TapSplitInfo { areas: [{ rect: TapStripRect | null, centerPx: number | null }] }`) を返す provider を差し込める。コマンドはエリア番号付きで通知される (`TouchCommandHandler(cmd, areaIndex)`)。provider は `pointerup` のたびに評価される (Issue #105 以降は長押し判定のタイマー満了時にも評価されうる。pointerdown では呼ばない)。

- 画面半分ルールへのフォールバックは、provider 全体が使えない場合 (provider が全く設定されていない / provider が null を返した / provider が例外を投げた) と、そのポインタのエリアが info に無い・利用不可 (`centerPx: null`・非有限値) の場合に、そのポインタについてだけ行われる (x < canvas 幅 / 2 → `left`、それ以外 → `right`。中央ちょうどは右扱い)。他エリアの基準を借りることはない。落下ブロックが無いエリアは rect: null で返され、左右判定はそのエリアのコンテナ中心でそのまま行う。バトルでは片方の盤面サイズが未確定でも、そのエリアだけが利用不可になり健全な側の分類は維持される。provider は任意の拡張であり、その失敗で基本入力である左右移動を失わせないための設計。
- 配線は `main.ts` の `setActiveScene` が担う: シングルでは `gameScene.board` (エリア 1 件)、バトルでは `battleScene.p1` / `p2` 両方 (エリア 2 件 + テリトリー数 2) の落下ブロックとコンテナ中心を参照する closure を設定し、タイトル / リザルトでは `null` を渡して解除する。closure は `layoutMode` / `viewW` 等の可変変数を参照するため、リサイズやレイアウトモード変更に自動で追従する。
- テリトリー (バトル, Issue #144): テリトリー数 2 のとき、画面中心 (canvas CSS 幅 / 2) が境界になり、pointerdown 位置で各ポインタのテリトリー (0 = P1 / 1 = P2) が固定される。各ポインタは独立に追跡・分類され (長押しもポインタ単位)、コマンドのエリア番号で `BattleScene` が対応プレイヤーへ振り分ける。ひねり (#110) の組はテリトリー単位で作り、別テリトリーの指同士は組にならず互いの分類も抑止しない。シングル (テリトリー数 1) では全ポインタがエリア 0 で従来通りの挙動になる。
- 矩形の算出は `src/scenes/layout.ts` の純粋関数 `fallingBlockTapRect` が担う: 盤面原点 + 列・行 × `CELL_SIZE` でビュー座標の矩形を求め、canvas CSS サイズ / ビューサイズの比でスケールする。空中フェーズでは row が `SPAWN_ROW` (-2) のため `topPx` は負値になりうる (盤面より上空の矩形として正しい)。
- 左右判定の基準 `centerPx` (Issue #144) はコンテナ (ビーカー = プレート写真) の中心で、`layout.ts` の純粋関数 `containerCenterPx` が担う: ビュー座標で `(boardViewX - beakerPlateLeftOverflowPx(boardW) + beakerPlateWidthPx(boardW) / 2) * (canvasCssWidthPx / viewW)` (プレート左端 + プレート幅 / 2 を `fallingBlockTapRect` と同じ横スケールで変換。`contactShadowRect` の centerX と同じ導出)。盤面幅 240px では盤面左端 + 約 115.65px で、盤面中心 (+120px) とは異なる。シングル・バトルの各盤面で共用し、`main.ts` の provider がエリアごとに矩形と中心を合わせて返す。

#### 2 本指回転とバトルのテリトリー分割 (Issue #110 / #142 / #144)

スマホでの回転は **2 本指ジェスチャのみ** で発火する。タップでは回転しない (斜めタップ回転は Issue #142 で提案されたが、左右移動だけしたいときに誤爆するため kako-jun が不採用にした。タップ分類は上下が #84 の列ストリップ基準、左右が #144 のコンテナ中心基準)。

- **ひねり (Issue #110)**: 2 点間ベクトルの角度変化を累積し、`TWIST_ROTATE_THRESHOLD_RAD` (±45°) を超えたら `rotateRight` (時計回り) / `rotateLeft` を 1 回発火して再び溜め直す (re-arm)。
- **2 本指ドラッグ (Issue #142)**: 2 点の重心 (centroid) の符号付き水平移動量を累積し、`TWIST_DRAG_THRESHOLD_PX` (±50px) を超えたら `rotateRight` (右へのなぞり) / `rotateLeft` (左へのなぞり) を 1 回発火して再び溜め直す。斜めドラッグは水平成分だけで判定し、純粋に縦方向のドラッグや、ほぼ静止した 2 本指では何も発火しない。どちらの測り方が発火しても **両方の累積をリセット** する (1 回の越境 = 回転 1 回)。単独タッチのタップ分類には一切手を入れない。
- **テリトリー分割 (Issue #142 の領域分割を Issue #144 の統合モデルで実装)**: バトルは 1 画面ローカル 2 人プレイで、provider 登録時にテリトリー数 2 を渡すと画面中心 (canvas CSS 幅 / 2) が境界になる: 左半分 = エリア 0 (P1)、右半分 = エリア 1 (P2)、中央ちょうど (`x < width / 2` でない側) は P2。各ポインタは pointerdown の時点でテリトリーへ固定され、以後そのテリトリーで追跡される。同じテリトリーの 2 本指だけが組になって 2 本指ジェスチャ (ひねり / ドラッグ) になり、別テリトリーに 1 本ずつのポインタは回転にならず、それぞれ独立した単独ジェスチャとして自エリアの provider 基準 (自盤面のコンテナ中心 + 落下ブロックの列ストリップ) で分類される。コマンドは `handler(cmd, areaIndex)` で通知され、`BattleScene` がエリア 1 を P2 盤面、それ以外 (0) を P1 盤面へ振り分ける。シングルではテリトリー数 1 のため全ポインタがエリア 0 になり、従来通りの挙動になる。`setTapSplitProvider(null)` は provider の解除と併せて全ポインタの状態を破棄する (Issue #142 の領域リセットと同じ漏れ防止)。

### ソフトドロップ (押している間だけの fast-fall、`PlayerBoard.startFastFall` / `endFastFall`)

Issue #363 でラッチ式 (`tryDrop`、Issue #84 で一発ブースト方式から作り替え) を撤去し、Issue #105 の長押し加速に対コマンド (`dropStart` / `dropEnd`) へ一本化した。全入力経路が `startFastFall` / `endFastFall` を通る:

| 入力 | 開始 | 終了 |
| --- | --- | --- |
| キーボード ↓ / テンキー 2 (バトルは P1 = S / P2 = ↓) | keydown (初回のみ) → `dropStart` | keyup → `dropEnd` |
| タッチ: 列ストリップ内・矩形より下 (下ゾーン) の長押し | 保持タイマー満了 (`dropHoldDelayMs`、既定 100ms) → `dropStart` | ポインタ終了 (pointerup / pointercancel / window blur / detach) → `dropEnd` |

下ゾーンの単発タップでは何も起きない (タップ分類の下ゾーンは内部マーカーとして長押し判定にだけ使い、コマンドは発火しない)。

- **着水前は無効 (Issue #174)**: ピースが着水するまで `startFastFall()` は完全な no-op で、保持状態も立たない (空中での押下は破棄され、着水後に持ち越されない)。判定は `PlayerBoard.hasFallingEnteredWater` (着水スプラッシュのラッチ `enteredWaterBlock` が対象ピースを指すか、純粋関数 `hasEnteredWater` (`src/game/spawn.ts`、最下セルが `WATER_ENTRY_ROW` 以上) のどちらか)。位置述語を併用するため、復元された水中ブロック (スプラッシュのエッジを踏んでいない) でも即座に fast-fall できる。全入力経路 (キーボード ↓ / タッチの下ゾーン長押し、バトルの両プレイヤー) が同じゲートを通るため規則が揃う。
- 保持中は毎 `update` の物理ステップ前に `velocity` が `FAST_FALL_VELOCITY = 12.0` rows/s (`src/input/constants.ts`、水中物理の `MAX_VELOCITY` と同値) を下回らないよう引き上げる。物理ステップ自体 (着水クッションの `ENTRY_DRAG` を含む) には手を入れないため、着水クッション (PR #86) はそのまま効く。即時ブーストは行わない (次の update で速度下限が即座に効くため、体感の遅延は 1 フレーム以内)。
- `startFastFall` は開始時点の落下ブロックに束縛された保持状態 (`fastFallHeld` / `fastFallHeldBlock`) を立て、`endFastFall` で解除する。着地・スポーン・初期化・破棄でも解除される。`update` は参照が一致するブロックにだけ速度下限を適用し、対象参照が現在のブロックと食い違っていたら保持状態自体を解除するため、解除経路の取りこぼしがあっても次のブロックへは漏れない。
- `endFastFall` の速度の戻し方は区間で異なる: 水中では速度に触らず、水中物理の粘性抵抗が終端速度へ自然に減衰させる。空中 (対象ブロックがまだ落下中で `row < WATER_ENTRY_ROW`) には抵抗が無く自然減衰しないため、スポーン位置から静止で自由落下した場合のその row での速度 (`src/physics/UnderwaterPhysics.ts` の純粋関数 `freeFallVelocityAtRow`) へ明示的にクランプして通常速度へ戻す。
- タッチ側の長押し判定: `TouchManager` は pointerdown から `dropHoldDelayMs` (既定 100ms) の間、開始位置から長押し取り消し閾値 (`holdCancelThresholdPx`、既定 50px) 以上動かずに押され続けた場合に、開始位置を分類して下ゾーンなら `dropStart` を発火する。provider は pointerdown では呼ばず (既存の評価回数仕様を維持)、長押し判定のタイマー満了時にだけ追加で評価する。上ゾーンの長押しでは何も発火せず、ハードドロップは pointerup の 1 回だけ。
- シーン切替時の teardown は `TouchManager.detach` を経由しない (本番の `main.ts` は共有 Manager を付けたまま、`attachInputs` の戻り値の unsubscribe だけを呼ぶ) ため、`GameScene` / `BattleScene` の unsubscribe 自身が `endFastFall` を 1 回だけ呼んで加速を終わらせる (繰り返し呼び出しは安全。バトルは P1 を無条件に、P2 は長押し中だったときだけ終わらせる)。キーボード側も購読解除で同じ経路に合流する。

### ハードドロップ (`PlayerBoard.tryHardDrop`)

Issue #84 で新設。キーボード `↑` / テンキー・数字キー `8`、タッチの列ストリップ内の上タップから発火する。

- 落下ブロックを `findLandingRow` の着地行まで瞬間移動させる。着地行が求まらない (`null`) 場合は完全に no-op (空中フェーズも消費せず、fast-fall 状態・着水検知の前回行も触らない)。
- 移動だけが瞬間で、着地・固定・連鎖判定・水面ルールは通常着地と同一の規則で処理する (実装は `update` 内の着地パスを再利用するのではなく、`tryHardDrop` が規則を揃えて再実装した並行パスであり、等価性は対照テスト HD-17 (自然着地との比較) で固定している): 現在 row → 着地行で水面を跨ぎ着地行が盤面内なら着水スプラッシュ (`onEnterWater`) を 1 回発火し、`lockFallingBlock` が実際に固定した場合のみ着地演出・音を出し、`startChainSequence` は lock が no-op でも起動する。空中フェーズ中ならフェーズを終了して直接着地する。fast-fall 状態は着地で解除する。
- ロックディレイ (Issue #141、上記「ロックディレイと回転アニメーション」参照) は経由しない: 接地中でタイマーが回っているピースへのハードドロップも同様で、タイマーはその場で破棄して即固定する (固定後のピースにタイマーを残さない)。

### 入力封じ (`GameScene` で集中管理)

各 Manager は「コマンド発火」までを担当し、ゲーム状態は参照しない。封じロジックは `GameScene.handleKeyboard` / `handleTouch` に集約され、転送先の `PlayerBoard.tryMove` / `startFastFall` / `tryHardDrop` 側でも同じ条件をガードする:

- `state.status !== 'playing'` (= `paused` / `cleared` / `gameover`) のとき: `left` / `right` / `dropStart` / `hardDrop` を無視
- `isChaining = true` のとき: `left` / `right` / `dropStart` / `hardDrop` を無視
- `togglePause`: `playing` ↔ `paused` のみ。`cleared` / `gameover` (終端状態) では無視
- `restart`: 常時有効 (`cleared` / `gameover` からの復帰に必要)。`setRestartSource()` 未設定なら no-op (バトルでも同じ扱い。下記「リスタートソース」参照)

### リスタートソース (`RestartSource`)

`GameScene.setRestartSource({ build(): GameState | null })` で注入する。`main.ts` では `PuzzleRotation.current()` + `buildGameStateFromPuzzle` を `build` に渡す。タイトル画面 (#21) 実装時は別ソースに差し替えることで「タイトルへ戻る」も同じ仕組みで作れる。

バトル版 (Issue #87) も同じ仕組みで、`BattleScene.setRestartSource({ build(): { p1State, p2State } | null })` (`BattleRestartSource`) で注入する。`main.ts` の `startBattle()` は `createBattleRestartSource` (`src/scenes/battleRestartSource.ts`) 経由で現在のお題から独立した 2 つの state を作る `build` を渡し (どちらか失敗したらエラーをログして `null` を返し、リスタートは行われない)、`BattleScene` 側は両 state に `spawnNextBlock` で `fallingBlock` を補充してから `initWithStates` で両盤面を再初期化する。再初期化で送受信お邪魔の保留とシーンの `settled` フラグも初期状態に戻るため、新規のバトル開始と等価になる。再初期化の時点で旧盤面の連鎖がまだ走っていても、その継続は新盤面に漏れない: `PlayerBoard.runBoardChain` の `onClear` は state の同一性が変わっていたら副作用 (描画・エフェクト・音・お邪魔加算・`onChain` 通知) を全て抑止する (旧連鎖自体は旧 state の上でのみ完走し、新 state には触れない)。連鎖中フラグ (`isChaining`) はシーケンス ID で所有者を管理し、旧連鎖の継続が新盤面の連鎖のフラグを落とすこともない (Issue #87 レビュー M1/S2)。この抑止はシングルプレイ側でも同じ経路で効く。

## 着水エフェクト (Issue #17)

ブロックが水面に「たぷん」と落ちる演出 + 盤面下部 (積層) への着水演出を、3 つのレイヤーで構成する。GameState は触らず、`GameScene` が以下を「上に重ねるだけ」で完結させる。

### 3 つの構成要素

| 要素                                      | 役割                                                                          |
| ----------------------------------------- | ----------------------------------------------------------------------------- |
| `WaterSurface` (`y=0` 水面)               | 常時 sin 波で揺らぎ、`splash(x, intensity)` で局所波紋を 500ms 発生           |
| `BubbleParticleSystem` (盤面と同レイヤー) | 泡アートワークのスプライトを上方向にゆっくり立ち上がらせるパーティクル管理 (Issue #82 でスプライト化、#19 でも共用) |
| `SplashDropletSystem` (盤面と同レイヤー) | 着水時に水面から跳ね上がる水滴しぶき (水面より上専用、Issue #82) |
| `BoardRenderer.shake(row, col)`           | 着水セルだけを 600ms の減衰横揺れ (`sin(2π·12Hz·t) · (1−age) · 3px`)          |

### 呼び出しタイミング (`GameScene`)

1. **ブロックが水面を通過したとき** (Issue #68 で変更、Issue #82 で水滴化): スポーンはビーカー上空 (`SPAWN_ROW = -2`) で起きるため、スポーン時点では波紋・水滴は出さない (旧 `onSpawn` のスポーン時点スプラッシュは廃止。SFX `block-spawn` はスポーン時に従来通り鳴る)。落下中ブロックの中心が水面 (`board y=0`) を下向きに跨いだフレーム (純粋関数 `enteredWater`: row が -0.5 を跨ぐ) で `PlayerBoard` が `BoardEffects.onEnterWater(col)` を呼ぶ。
   - `WaterSurface.splash(x, 0.7)`: 控えめな波紋。
   - `SplashDropletSystem.emitDroplets({ x, y: 0, count: 8 })`: 8 個の水滴しぶき (Issue #82)。旧 `kind: 'spawn'` の着水泡 3 個は、泡が水面より上へ昇って見える物理的におかしい絵になっていたため廃止し、水面より上は水滴で表現する。
2. **ブロックが盤面下部 (積層) に着水したとき** (= `tick` 内で `landingRow` に到達した瞬間): `BoardEffects.onLand(row, col)` を呼ぶ。
   - `WaterSurface.splash(x, 1.0)`: 強めの波紋。
   - `BubbleParticleSystem.emitBubbles({ x, y: row*CELL_SIZE + CELL_SIZE/2, kind: 'land', count: 4 })`: 4 個の泡。
   - `BoardRenderer.shake(row, col)`: 着水セルの横揺れ (0.6 秒で減衰)。
3. **毎フレーム**: `WaterSurface.update()` と `BubbleParticleSystem.update(deltaMS)` と `SplashDropletSystem.update(deltaMS)` を Ticker から呼ぶ (`state.status` に関わらず常駐アニメは続ける)。

### `BubbleKind` の区別 (`land` / `clear`)

呼び出し元の意図を `kind` で明示する。`land` は #17 由来、`clear` は #19 で別パラメータを持つ (下記)。旧 `spawn` (着水) は Issue #82 で廃止し、水滴 (`SplashDropletSystem`) に置き換えた。

### 命名注: `emitBubbles`

PIXI の `Container` は `EventEmitter` を継承するため、`emit()` 名は型レベルで衝突する。`BubbleParticleSystem.emitBubbles()` の名前はこの衝突を避けるため。

## 消去時の泡 (Issue #19)

ブロックが消えるとき「水中で気泡になってほどけて昇る」演出を、既存の `BubbleParticleSystem` の `kind: 'clear'` バリアントで発火する。新規レイヤーは増やさず、着水演出 (#17) と同じパーティクル系に乗せる。

### ChainRunner の `onClear` フック

`runChain(state, { onClear })` の `onClear` は **消去発生の直前 (clearCells 呼び出しの直前)** で呼ばれる。コールバックには消去対象セルの `Set<row * cols + col>` と、**increment 後の連鎖段数 `chainLevel` (1 始まり)** が渡る (S13、Phase 3 post-review)。

- 消去前に呼ぶ理由: 位置情報を使って演出を発火するため。clearCells 後だと board から値が消えてしまい、座標復元が `Set` キー経由 (row, col) でしかできなくなる。位置情報のみで十分な現状の演出には影響ないが、将来「消えた色を残した泡」等を入れる場合に備えて消去前のタイミングを正本とする。
- 消去が発生しないステップでは呼ばれない (= ループ終了条件と等価)。
- 連鎖が発生したら 1 段ごとに呼ばれる。連鎖時は連続して泡が立ち上がる絵になる。

### `'clear'` バリアントのパラメータ

`BubbleParticleSystem` の `VARIANT_PARAMS.clear` で定義:

| パラメータ | 値                | 備考                                              |
| ---------- | ----------------- | ------------------------------------------------- |
| 個数       | 4 (固定)          | `GameScene.emitClearBubbles` で `count: 4` を渡す |
| 上昇速度   | -25..-45 px/s     | `'land'` (-30..-70) よりも遅め                    |
| 寿命       | 1500..2500 ms     | 水面に向けてゆっくり昇る尺                        |
| 半径       | 2..5 px           | 元ブロック (48px 矩形) よりかなり小さい           |
| 横揺れ     | ±10 px sin        | 周期は他バリアントと共通 (`sin(ageMs / 200)`)     |
| 見た目     | 泡アートワークのスプライト / 基本 alpha 0.55 | Issue #82 でベクター円から写実スプライトに置換 |

### 呼び出しタイミング (`GameScene`)

`PlayerBoard.startChainSequence` で `runChain(state, { onClear: (positions, chainLevel) => this.emitClearBubbles(positions) })` を渡す。`emitClearBubbles` は位置 `key = row * cols + col` から (row, col) を復元し、各セル中心 `(col * CELL_SIZE + 24, row * CELL_SIZE + 24)` で `emitBubbles({ kind: 'clear', count: 4 })` を発火する。`chainLevel` は SFX (`chain-up`) の閾値判定にも使う (S13、Phase 3 post-review)。

連鎖時はループの各ステップで `onClear` が呼ばれるため、段ごとに泡が立ち上がる。`stepDelayMs` (デフォルト 250ms) と泡の寿命 (1500..2500ms) の組み合わせで、次の段の泡が前の段の泡と重なって昇る絵になる。

### 本 Issue ではやらないこと

- 「爆発の中心からの閃光」は描かない (本 Issue は泡のみ)。
- 連鎖カウント表示は別 Issue。
- 音は #22。

## 盤面演出の統括 (Issue #57)

dev-doctrine 監査 (規律3: 単一責務) で、`PlayerBoard` が物理・連鎖・スポーン・入力に加えて「気泡 emit / 着水波紋 / 盤面シェイク」の演出発火まで一身に抱えていた点を切り出す。演出発火を `effects/BoardEffects.ts` に集約し、`PlayerBoard` は「レイアウト (各サブシステムの生成・レイヤー配置・破棄) + 統括 + 進行 (物理/連鎖/スポーン/入力)」に責務を絞る。

設計判断:

- **API はゲームイベント語彙**: `onEnterWater(col)` (Issue #68 で `onSpawn(col)` から置換。スポーン時ではなく水面通過時に発火) / `onLand(row, col)` / `onClear(positions)` / `update(deltaMS)` / `destroy(options)`。`PlayerBoard` は演出が要る局面で `this.boardEffects?.onXxx(...)` を呼ぶだけで、`emitBubbles` / `splash` / `shake` を直叩きしない (互換ラッパは残さない)。
- **座標変換は BoardEffects 側**: 「col → セル中心ピクセル (`col*CELL_SIZE + CELL_SIZE/2`)」「clear positions の key (`row*cols+col`) 復元」など演出固有の計算は BoardEffects が持つ。`CELL_SIZE` 依存は BoardEffects に閉じる。
- **所有権の移譲**: `WaterSurface` / `BubbleParticleSystem` / `SplashDropletSystem` (Issue #82 で追加) の生成・破棄 (所有) を BoardEffects に移す。`PlayerBoard.initWithState` は各者を生成して addChild (= レイヤー順の制御は統括責務として PlayerBoard が保持) した直後に BoardEffects へ引き渡し、`destroy` 時は `boardEffects.destroy(options)` で破棄する。
- **`BoardRenderer` は所有しない**: 盤面・ブロック描画は別責務なので BoardEffects は `BoardRenderer` を持たず、シェイクだけを `ShakeTarget { shake(row, col) }` インターフェース越しに委譲する (循環依存も回避)。
- **SFX はスコープ外**: `SoundManager` はゲームイベント音であり視覚演出層とは別概念のため BoardEffects に含めない。`block-spawn` / `block-land` 等の SFX 発火は引き続き `PlayerBoard` が演出イベント呼び出しと同じ箇所で行う (Issue #57 はあくまで視覚演出の切り出し)。

挙動は完全不変: 同じイベントで同じ引数 (intensity / count / kind / 座標) の演出が出る。`BoardEffects.test.ts` が各 API → 下位サブシステムの引数を縛り、`PlayerBoard.test.ts` / `BattleScene.test.ts` / `ChainRunner.order.test.ts` が進行ロジックの安全網になる。

## エフェクトアートワーク (Issue #82)

kako のプレイテスト指摘 (ベクターのヒビ・層状の円の発光・輪+点の泡が「丸のパターン」に見える / 着水泡が水面より上に上がるのは物理的におかしい) を受け、消去・泡・着水の見た目を写実アートワークのスプライトに置き換えた。ゲームルール・タイミング (ゴースト 3 段階の境界、`GHOST_DURATION_MS = 1500`) は不変。

- **アセット**: `src/assets/effects.ts` が `fx-crack-{1..4}.png` / `fx-glow-{1,2}.png` / `fx-bubble-{1..4}.png` / `fx-droplet-{1,2}.png` をプレートと同じ流儀で読み込む (生成・加工方法は DESIGN.md §4)。`main.ts` の bootstrap で `loadPlates()` と並べて `loadEffectTextures()` を await する。テクスチャが null (テスト/失敗) のときは、そのアートワーク要素を描かないだけ (旧ベクター描画へのフォールバックはしない)。
- **消去ゴースト (`BoardRenderer.drawGhost`)**: 崩壊段階のヒビはベクター放射線 → ヒビスプライト (バリアント/回転/反転/スケールは `ghostRand(seed)` で決定的に散らす。暗色 tint の下地 + 白 tint の本描きで「暗い溝 + 白い縁」を再現。Issue #98 で、ヒビはブロック表面の傷であるため輪郭外へ出ないよう、両パスを本体と同じ変換の角丸矩形マスク (純粋関数 `crackMaskRect`) で切り抜くよう変更。拡大率・回転・反転の散らしと決定性は不変で、マスクは専用プールで使い回し、発光・泡へ再利用される fx スプライトには残らない)。気化段階の発光は層状円 → 発光スプライト (ブロック色 tint + 白芯の小さい重ね)。泡化段階の泡はベクター円 → 泡スプライト。破片 (多角形) と発光微粒子 (小さい点) は従来通り Graphics。
- **泡は水中専用**: `BubbleParticleSystem` は Graphics から泡スプライトに置換 (バリアント/回転は注入 rng でパーティクルごとに散らす。radius がスプライト半径に写る)。泡の上端 (`y - radius`) が水面 (`y = 0`) に達した泡は水面で弾けるものとして即座に消す (全 kind 共通)。ゴースト側の泡も同様に、水面へ近づくとフェードし上端が水面に達したら描かない。
- **着水は水滴**: `BoardEffects.onEnterWater` は波紋 (0.7、従来通り) + `SplashDropletSystem` の水滴 8 個。水滴は水面 (y=0) から上向き初速 (-80..-170 px/s) + 重力 (380 px/s²) の放物線で、中心 (軌跡) は水面より上 (y<=0) だけを飛び、水面に戻った瞬間に消える (スポーン直後はスプライトの下半分が水面を跨ぐことがあるが、これは実際のしぶきが半分水に浸かる見た目として許容する)。泡の旧 `'spawn'` kind は廃止した。

## アンビエンス (Issue #82 第2期)

ゲームイベントに紐付かない常駐の「気配」を 3 系統追加した。いずれも装飾スプライトの alpha/scale アニメーションのみで、ルール・物理・スコア・幾何には触れない。

- **環境泡 (所有: `BoardEffects`)**: `BubbleParticleSystem` に kind `'ambient'` (半径 1.5〜3.5px、alpha 0.35、上昇 -20..-34 px/s、寿命 9〜15 秒) を追加し、`BoardEffects` 内のスケジューラが 2.5〜6 秒間隔 (`AMBIENT_BUBBLE_INTERVAL_MIN/MAX_MS`) でランダムな列の最下行中心から 1〜3 個 (`AMBIENT_BUBBLE_COUNT_MIN/MAX`) を発火する。スケジューラは専用 rng とタイマーを持ち、`BoardEffects.update` から進める。新規発生はプレイ中のみ: `PlayerBoard.update` が毎フレーム `setAmbientActive(state.status === 'playing')` を設定し、ポーズ・終了後はタイマーが止まる (既存の泡の上昇・消滅は継続)。バトルでは盤面ごとに `BoardEffects` があるため自動で盤面単位になる。水中専用ルール (水面で弾けて消える) は全 kind 共通で環境泡にもそのまま適用される。なおプレート写真に焼き込まれた泡は Issue #82 時点では残置だったが、Issue #92 でプレートを編集再生成して除去した (後述の結露の節も参照)。現在、水中の泡は環境泡のみである。
- **結露 (所有: `PlayerBoard`、`CondensationSystem`)**: ビーカーの外側のガラス面に付く滴。`PlayerBoard.initWithState` がプレート写真のある場合のみ生成し、`BeakerFrame` front より前 (観る側のガラス表面) に addChild する。所有・破棄は `PlayerBoard` (再初期化時と `destroy` で破棄)。置き場所は `condensationRegions(boardWidth, boardHeight)` (純粋関数) が返す 4 帯: プレート外形矩形 (比率のみから `plateOuterRect` で導出、`BeakerPlate` の逆算と同じ) の内側の左右のガラス余白 + 水面より上の帯に、Issue #94 で水域の前面ガラス (盤面矩形の内側 = 容器の外側表面) の帯 `front` を加えた。帯の抽選は重み付き (純粋関数 `pickCondensationRegion`、`CONDENSATION_REGION_WEIGHTS`: front 5 / top 2 / left 2 / right 1) で、結露は冷たい面 = 水に触れている前面に付くという物理観から front を最も重くする。前面の滴は可読性のため控えめにするが、サイズ帯は配置された帯ではなく抽選した帯で決まり、フォールバック先の帯でも維持される (フォールバックで rng の消費回数は変えない設計): front 抽選時は基準サイズ 6〜7.5px (`CONDENSATION_FRONT_SIZE_MIN/MAX_PX`)、他帯抽選時は 9〜16px で、front 抽選の小さい滴が left/top に落ちることや、他帯抽選の 9px の滴が front に落ちることがある。front に置かれた滴の実効制約は、表示幅上限 12px (`CONDENSATION_FRONT_MAX_DISPLAY_PX` = 基準サイズ × 成長倍率。表示幅がこれを超える滴は前面に置かない) と alpha 上限 0.5 (`CONDENSATION_FRONT_ALPHA`、他は基本 0.85) である。また front スポーンは中心 (centre) が盤面矩形内にあることが仕様で (front 帯は centre 基準)、描画範囲 (extent) は盤面矩形ではなくシルエット内に収まることが制約になる。シルエット制約は前面でも従来通り extent 全域に適用される。盤面矩形の外側の帯については「外側」を滴の中心ではなく描画範囲 (extent) で保証する: スポーン位置は滴ごとの最大半径 (`condensationMaxHalfExtents`、最悪で横半分 12.8px / 縦半分 25.6px) で帯の内側へクランプする (左右のガラス余白を流れる滴は描画範囲が盤面の x 範囲と重ならないため、従来通りプレート下部まで流れる)。Issue #92 で追加した制約: 描画範囲の全域がビーカーの実シルエットの内側に収まること。シルエットは `src/assets/plates.ts` の `BEAKER_SILHOUETTE_PROFILE` (純粋データ) として持つ: プレート画像の各行で水平方向の輝度勾配が最大になる列をガラス外形の縁として実測した値で、本体 (v ≤ 0.92) は左 0.083 / 右 0.915 の直線、底は v ≈ 0.92 から丸く窄まり `BEAKER_SILHOUETTE_BOTTOM_V` = 0.965 が底面の下端。`beakerSilhouetteAt(v)` (純粋関数) が節点間を線形補間し、`CondensationSystem.silhouetteCentreRangeX` (純粋関数) が滴の高さ範囲における最内側の左右端から中心 x の許容範囲を導く。スポーン時は選んだ帯で許容範囲へクランプし、シルエットへ寄せた結果が盤面矩形に入る帯 (front を除く) は使わない。どの帯にも収まらない滴 (例: 右壁は盤面 240px 換算で約 5px 幅しかなく最小の滴も収まらない) は他の帯を順に試し、それでも収まらなければスポーン自体をしない。流下中は毎フレーム流下先の高さで許容範囲を求めて x を追随させ (底の丸みのテーパーに沿う)、収まる位置が無い高さに達した滴はシルエットの外に出る前に消す。Issue #94 で追加した非重なりの保証: 滴を「現在の描画範囲の最大半分」を半径とする円で近似し (`condensationRadiusPx`)、任意の 2 滴で中心間距離 >= r_i + r_j + `CONDENSATION_MIN_GAP_PX` (3px) がライフサイクル全期間で成り立つようにする。スポーン時は将来の最大成長まで見込んだ半径 (`condensationMaxRadiusPx`) 同士で判定し (`condensationCirclesClear`)、成長時は純粋関数 `condensationGrowthLimit` で隣接滴に触れる手前で上限倍率を切り、流下時は伸び・移動で他滴と干渉する前に (シルエット消去と同じ流儀で) 消す。上帯から流れ始めた滴の扱いも Issue #94 で変更した: 同一ガラス面の続きとして水面ライン (y=0) を越えて前面へ移ることを許可し、越えた時点で前面側の扱い (サイズ・alpha 上限と前面の消去条件) に切り替える (従来は描画範囲の下端が y=0 に届く前に消していた)。ただし移行フレームには 1 フレームの例外がある: alpha は同フレームで 0.5 系に切り替わるが、表示幅の 12px 上限は移行翌フレームから効き、移行フレーム自体は表示幅上限の例外になる。前面を流下する滴は表面に沿って下り、底部シルエット (`BEAKER_SILHOUETTE_BOTTOM_V`) を越える前にシルエット追随の null 経路で消える。なお Issue #92 ではプレート自体も編集再生成し、焼き込まれていた泡・水滴状の斑点を除去した (構図・水面ライン・シルエットは不変で、`BEAKER_INNER` と上記プロファイルの実測照合済み)。ライフサイクルは growing (4〜9 秒で 1.3〜1.6 倍) → sitting (1 秒ごとの抽選で確率 0.08 で流れ開始、最大 14 秒でフェードアウト) → running (300 px/s² で加速、150px 流れるかプレート下部で消滅)。頻度は Issue #94 で大幅に間引いた: 最大同時 3 個 (旧 6 個)、スポーン間隔 7〜16 秒 (旧 1.4〜3.8 秒)、流れ確率 0.08 (旧 0.16)。シングル (横長・縦持ち) / バトルとも `PlayerBoard` 経由で出る。旧 `GameScene` 互換モード (app あり) も同じ `PlayerBoard` を使うため結露は出るが、月明かり (下記) は `main.ts` の stage 配線のため互換モード単体では出ない。
- **シルエットプロファイルの再計測手順 (Issue #92 レビュー S1)**: `BEAKER_SILHOUETTE_PROFILE` は beaker.jpg の実測値であり、プレートを再生成・差し替えたら必ず再照合する。手順: (1) まず寸法が 504×1064 のままかを確認する (`plates.test.ts` の S1 テストが JPEG の SOF マーカーから寸法を検証しており、寸法が変わっていればそこで落ちる。寸法自体が変わった場合は比率の前提が崩れるため、以下の計測を全行やり直す)。(2) 画像をデコードし、各行 y (v = y / 1064) について画素の輝度 (RGB の平均等、行内で一貫した単一の指標) を列ごとに求め、隣接列との輝度差の絶対値 (水平輝度勾配) を取る。その行の左半分で勾配が最大になる列を左の外形縁、右半分で最大になる列を右の外形縁とし、それぞれ画像幅で割って比率 (u) にする。これがその v における {left, right} の生値になる。(3) 節点は、生値を v 方向に並べたときの折れ点に置く: 左右端がほぼ一定の区間 (本体の直線部) は区間の両端だけを節点とし (現行では v=0 と v=0.92)、底の丸みで内側へ寄り始めてからは寄り方 (傾き) が変わる v ごとに節点を置き (現行では v=0.93 / 0.94 / 0.95)、底面の平坦部に入った節点と、ガラスの縁が消える下端の v (= `BEAKER_SILHOUETTE_BOTTOM_V`、現行 0.965) を最後の節点とする。節点値はその v の行の生値を基本とし、近傍行のばらつき (現行の縁測定で 1〜4px 程度) を平滑化するため前後数行の中央値を採る。(4) 測り直した節点列で `BEAKER_SILHOUETTE_PROFILE` を差し替え、`beakerSilhouetteAt` の節点・補間テスト (plates.test.ts の A1〜A11) と結露のシルエット制約テストの期待値を新しい節点に合わせて更新する。計測自体は JPEG デコードを伴うためリポ内のテストでは行わず (寸法の SOF 検証だけをテストに残す)、計測は使い捨てのスクリプトで実施して結果の節点値だけをコードに残す。
- **月明かり (所有: `main.ts` の stage、`MoonlightRays` + `moonlightParams`)**: kako 自作の別プロジェクトからの移植。パラメータ系は `moonlightParams.ts` の純粋関数群 (間隔 30〜120 秒、出現長・ピークの重み付き抽選、包絡、姿勢、`moonlightTint`) に切り出し、乱数は `RandomSource` (`() => number`) で受ける。`MoonlightRays` は最大 2 枚のスプライト (blendMode `'screen'`、tint = HSV(215°, 彩度, 1)) を使い回す Container で、待機中はタイマー減算のみ。配線は共有背景経路: `main.ts` が stage に環境プレート (backdrop) の直後・`SceneManager.world` の直前に 1 個だけ置き、ビュー寸法は `refreshLayout()` が `setViewSize` で渡す (portrait 切替時も再設定)。これにより stage の backdrop が見えているシーン (single / portrait / battle / result) では、ビーカーより下の背景レイヤーに、ゲームイベントと無同期で差し込む。タイトル画面と設定画面は `TitleScene` / `OptionsScene` 自身が全面の環境スプライトを world 内に持つため stage の月明かりはその下に隠れる (スケジューラ自体は動き続ける)。素材は移植元の光条画像を 512×768 に縮小した `fx-ray-{1..4}.webp` を `effects.ts` の ray 種別として読み込む。

レイヤー順のまとめ: stage 上は 環境プレート → 月明かり → world (シーン群)。`PlayerBoard` 内は従来順の最後尾側に 結露 (BeakerFrame front の直後、Next パネルの前) が加わる。

## テスト (Issue #18 / #20 / #17 / #19 / #21 / #22 / #31 / #57)

Vitest を導入した。`vitest.config.ts` の `environmentMatchGlobs` で **`src/input/**`、`src/scenes/**`、`src/audio/**`** を jsdom 環境、それ以外は Node 環境で動かす (純粋コア `src/persistence/gameStateCodec.test.ts` は Node、localStorage/URL を使う `src/persistence/saveStorage.test.ts` はファイル冒頭の `// @vitest-environment jsdom` ディレクティブで個別に jsdom 指定)。**現状 1207 tests passing (35 files)**。

テスト対象:

- `src/game/board.test.ts` — 消去判定の各パターン (1+2+4, 2+5, 7+7+7 は消える / 7+7 は消えない, 縦横同時, 単独 7 は消えない 等)、`findLandingRow`、`lockFallingBlock`、`applyGravity`、`clearCells`、`countSevens`、`canMoveFallingTo` (境界・衝突・浮動小数 row)。
- `src/game/randomBlocks.test.ts` — 境界値検証 + 100,000 試行で 7 の出現率が 2% に収束することを確認。
- `src/game/ChainRunner.test.ts` — 単発消去、重力経由の 2 連鎖、7+7+7 + 重力後の連続消去、消去 0 件で即終了。`stepDelayMs: 0` で実時間 wait を除去。`onClear` フック (#19) の呼び出し回数 / 引数 / 呼び出しタイミング (clearCells 前) も検証。
- `src/input/KeyboardManager.test.ts` — `KeyboardEvent` 発火でキー → コマンド変換、`preventDefault`、unsubscribe、attach 重複防御を検証 (jsdom)。Issue #84 で `ArrowUp` → `hardDrop`、テンキー (`e.code`) と数字キーの空間マッピング (5 = 無アクション、数字キー 2 は無割当) の検証を追加。
- `src/input/TouchManager.test.ts` — `PointerEvent` 発火でタップ位置の分類、長押し取り消し閾値カスタム、ポインタごとの独立追跡 (同じテリトリーの 2 本目はひねりへ移行し、別テリトリーのポインタは独立に分類)、`pointercancel` を検証 (jsdom)。Issue #84 で provider によるブロック基準 4 方向分類 (矩形内 = 無移動、ストリップ外の上下 = 左右)、provider 未設定 / null / 例外時の画面半分フォールバックの検証を追加。Issue #144 で左右判定はコンテナ中心基準へ変更され、バトルはテリトリー分割 (画面中心境界・ポインタ独立分類・エリア付き通知) とエリア別 provider 形式になった (ストリップ内の上下ゾーンはブロック基準のまま)。Issue #105 で長押しソフトドロップ (`dropStart` / `dropEnd` の対発火、保持タイマー満了前の移動での取り消し、下ゾーンの単発タップ (長押しに至らない pointerup) では何も発火しないこと、上ゾーン長押しの無発火、pointercancel / window blur / detach での `dropEnd`、provider の評価タイミング) の検証を追加。 Issue #142 で 2 本指ドラッグ回転 (重心の水平移動 ±50px で発火、斜めは水平成分のみ、縦のみ・静止は無発火、発火時に角度・ドラッグ両方の累積をリセット) と、テリトリー単位の回転 (同じテリトリーの 2 本指のみ組になる) の検証を追加。
- `src/scenes/effects/BubbleParticleSystem.test.ts` — `emitBubbles` での生成数、`update` の上昇移動、寿命到達での自動削除、`destroy()` のクリア (jsdom + 決定論的 RNG)。`kind: 'clear'` (#19) は `'land'` より上昇速度が遅いこと、速度レンジが -25..-45 px/s、寿命レンジが 1500..2500ms に収まることを検証。
- `src/scenes/effects/WaterSurface.test.ts` — `splash` での登録、500ms 経過後の自動削除、複数 splash の独立寿命 (jsdom + 手動クロック)。
- `src/scenes/effects/BeakerFrame.test.ts` — `getBackLayer` / `getFrontLayer` の取得、`destroy` 後の二重破棄耐性、デフォルト/カスタムオプションでの生成 (jsdom)。
- `src/scenes/SceneManager.test.ts` — `navigateTo` の即時スナップ (await 前にカメラが目的地に一致し、時間経過なしに Promise が解決すること)、連続 navigateTo、`applyCamera` の world 座標を検証。
- `src/scenes/TitleScene.test.ts` — `attachInputs(KeyboardManager)` 経由で 1 / 2 / Escape / Enter が `onSelect('single' / 'battle' / 'exit' / 'single')` を発火することを検証 (jsdom)。
- `src/scenes/ResultScene.test.ts` — R / Enter で `onRestart`、Escape で `onTitle` が呼ばれること、全 kind (cleared/gameover/win/lose) でコンストラクタが通ること、unsubscribe 後はキーが無効になることを検証 (jsdom)。入力猶予期間 (Issue #83、QA83-R 系) は DI した `now` を進める方式で、表示後 999ms の pointertap / Esc / R / Enter / Space が無発火、ちょうど 1000ms 以降は発火、入力なしでは時刻を進めても何も起きない (自動遷移なし) ことを固定。
- `src/audio/SoundManager.test.ts` — ミュート状態の persist/load、404 graceful、`playSfx` のクローン再生、`playBgm` の loop / cross-fade、`unlock` の AudioContext.resume と再 play を検証 (jsdom + HTMLAudioElement モック)。Issue #106 で合成 SFX (AudioContext モックで block-land / block-clear が合成で鳴り、対象外キーはファイル再生のまま) の検証を追加。Issue #131 で block-splash の合成再生とピッチ係数の伝播を追加。Issue #165 で block-splash を実音サンプル再生に変え、サンプル選択・ピッチ倍率 (±4%)・失敗時の合成フォールバック (error / play reject / Audio 例外・不在) の検証へ置き換えた。Issue #302 でファイル SFX バリアント一般化 (`SFX_VARIANT_COUNTS` 登録キーの番号付きファイル選択・ピッチ揺らぎ、未登録キーの単一ファイル再生) の検証を追加。Issue #313 でファイル SFX の WebAudio バッファ再生 (準備済みバッファは `AudioBufferSourceNode` で即時発音し Audio 要素を作らない、未準備時はロード開始 + HTMLAudio 経路、`unlock` での block-splash 全バリアントのプリロード、ctx suspended 時は WebAudio 経路を使わない、`destroy` 後の新しい ctx 経由でもバッファが使われないこと = `sampleBank.clear()` の配線、Audio 不在でも準備済みバッファの一般キーが WebAudio で鳴ること) の検証を追加。
- `src/audio/sampleBank.test.ts` — サンプルバンク単体 (Issue #313): fetch → decodeAudioData の事前デコードとキャッシュ、`play` の即時スケジュール (`start` の when = `ctx.currentTime`) と playbackRate = ピッチ係数、未準備時のロード開始 + false 返却、失敗記録による再試行抑止 (間隔内は再試行せず、`FAILED_RETRY_INTERVAL_MS` 経過後は nowFn 注入で 1 回だけ再試行を許可し再失敗で再度抑止)、機能検出 (fetch / decodeAudioData / createBufferSource 不在で無効化)、`clear` 後の世代ガードを検証 (jsdom + AudioContext / fetch モック)。
- `src/audio/sfxSynth.test.ts` — 合成 SFX パラメータ純粋関数 (`glassLandParams` / `glassCrackParams` / `splashParams`) の決定性・帯域・バリエーション・異常 rand への防御を検証 (jsdom)。Issue #131 でバリエーション機構 (`pickVariation` のバリアント選択・ピッチ帯域) と着水音の検証を追加。
- `src/persistence/gameStateCodec.test.ts` — serialize→deserialize の往復同一性 (空盤 / 全セル / float row / 負速度 / 各 status / 最小盤、参照非共有)、URL セーフ性 (生 `{}"`空白なし)、`deserializeGameState` の検証分岐をデシジョンテーブルで網羅 (壊れ JSON / バージョン不一致 / 寸法不整合 / セル値 0・8 / fallingBlock の col・row 境界 -1/境界/+1 / velocity 負値は受理 / status 妥当性) し不正は null 返却。再開可能性の純粋述語も検証 (`isResumableStatus`: playing/paused→true・cleared/gameover→false、`pickResumableState`: URL 優先→localStorage フォールバック→終端棄却の順序)。冪等・無副作用も検証 (Node、92 ケース)。
- `src/persistence/saveStorage.test.ts` — localStorage 単一スロットの save/load 往復・キー非衝突・空/壊れ/検証 NG スロット → null、`setItem`/`getItem`/`removeItem` の throw 握りつぶし、`readGameStateFromUrl` の抽出・欠落・先頭 `?` 有無、`toStateQueryParam` の二重 encode なし結合 round-trip を検証 (jsdom、20 ケース)。
- `src/persistence/bootPlan.test.ts` — 起動プランの純粋関数 `planBootRestore` を検証 (Issue #133): プランは `pendingContinue` / `continueFromUrl` のみで構成され (タイトル表示は呼び出し側の固定挙動)、URL 候補優先 → localStorage フォールバック、不正 / 終端状態 (`cleared` / `gameover`) の候補は `pendingContinue: null`、URL 由来の採用時のみ `continueFromUrl: true` (Node)。

**カバー済み** (Phase 3 review の should 指摘を #54 / #55 で解消): BattleScene のバトルロジック (お邪魔送信 `transferGarbage`、勝敗判定 `handleEnd`)、`PlayerBoard` の `consumePendingGarbage` / `garbageReceived`、ChainRunner の `onClear` 順序を `BattleScene.test.ts` / `PlayerBoard.test.ts` / `ChainRunner.order.test.ts` でカバー (#54 / #55)。

```bash
npm test          # 1 回実行
npm run test:watch # ファイル変更で再実行
```

PIXI.Graphics の WebGL/Canvas 描画自体は jsdom では動かない (`Not implemented: HTMLCanvasElement's getContext()` の警告が出る) ため、`scenes/effects` のテストはライフサイクル管理 (寿命・配列状態) に絞っている。BoardRenderer は state を見て毎フレーム再構築する純粋関数的な構造なので、テストせず手動確認に任せる方針は Issue #15 のまま据え置く。

## カラーマッピング

DESIGN.md セクション 2 (Block Colors) を `BlockValue` 1..7 にマッピングしたもの (`src/constants/colors.ts`)。Hex 値は DESIGN.md と完全一致させる。7 はお題のターゲットブロックなので、もっとも目立つ Magenta を割り当てている。

| BlockValue | DESIGN.md カラー名 | Hex       |
| ---------- | ------------------ | --------- |
| 1          | Rose               | `#ff6b9d` |
| 2          | Coral              | `#ffa06b` |
| 3          | Gold               | `#ffd93d` |
| 4          | Mint               | `#6bffb8` |
| 5          | Sky                | `#6bb3ff` |
| 6          | Purple             | `#a06bff` |
| 7          | Magenta            | `#ff6bff` |

ボード枠線は `UI_PRIMARY` (`#7c3aed`, Violet) で `alignment: 1` (内側) を指定する。ブロック上の数字テキストは `UI_TEXT_PRIMARY` (`#ffffff`) + Inter 700 (Google Fonts、`index.html` で読み込み)。

## シーン構成 (Issue #21)

タイトル / シングル / バトル / リザルト / 設定の 5 シーンを、**1 枚の巨大「宇宙誌面」コンテナ (= `SceneManager.world`)** の中に絶対座標で配置する (Issue #168 で棋譜再生画面が 6 つ目として加わり、Issue #365 であそびかた画面が 7 つ目として加わった)。画面切り替えは即時で、カメラは対象シーンの座標へアニメーションなしにスナップする (旧実装の `cubicInOut` tween によるパン&ズーム遷移は kako の指示で撤去)。例外はリザルトで、Issue #150 以降は誌面上の独立ページへカメラを動かさず、決着したゲーム画面のページ上にオーバーレイとして表示する (下記「リザルトオーバーレイと盤面凍結 (Issue #150)」参照)。

### 誌面上のシーン配置 (`main.ts`)

| シーン | 誌面ローカル (x, y) | scale | コンポーネント                                                   |
| ------ | ------------------- | ----- | ---------------------------------------------------------------- |
| title  | (400, 325)          | 1.0   | `TitleScene` (ロゴ + シングル/バトル/設定/終了の素のテキストメニュー。再開可能なセーブがあるときだけ「つづきから」行が先頭に加わる, Issue #133) |
| single | (1500, 325)         | 1.0   | `GameScene.board` (シングル用 `PlayerBoard`)                     |
| battle | (2700, 325)         | 1.0   | `BattleScene` (2 つの `PlayerBoard` を横並び)                    |
| result | (2000, 1200)        | 1.0   | `ResultScene` (cleared/gameover/win/lose に応じた見出し + score)。Issue #150 以降この変換は登録のみでカメラはここへ動かさず、`ResultScene` は土台ページ (single / battle) 上のオーバーレイとして配置する |
| options | (400, 1200)        | 1.0   | `OptionsScene` (サウンド：ON/OFF 切替 + 言語切替 + もどる, Issue #85 / #183) |
| replay  | (3200, 1200)       | 1.0   | `ReplayScene` (棋譜の再生画面、読み取り専用, Issue #168)          |
| howto   | (1500, 1200)       | 1.0   | `HowToScene` (あそびかた画面: 白線画 11 コマの図 + 背面ぼかしパネル + もどる, Issue #365) |

座標は誌面ローカル (= world Container の子としての位置)。`SceneManager(VIEW_W, VIEW_H)` がカメラ中心 → ビューポート中心への変換 (`world.x/y/scale`) を担う。

### `SceneManager`

```ts
class SceneManager {
  readonly world: Container
  registerScene(key, transform): void
  navigateTo(key): Promise<void> // 即時スナップ (遷移アニメーションなし)
}
```

- `navigateTo` は同期的に対象シーンへスナップし、解決済み Promise を返す。連続で呼んでも中間位置は経由しない。
- Ticker は `main.ts` の 1 個に統一する設計 (`TitleScene.update` → `GameScene.update` → `BattleScene.update` の順で 1 ループを回す)。`SceneManager` 自体はフレーム更新を持たない。

### 入力フォワーディング

`KeyboardManager` / `TouchManager` は **アプリ全体で 1 個** を `window` / `canvas` に attach。
「今アクティブなシーン」だけがコマンドを購読する設計で、`main.setActiveScene(key)` が前の購読を `unsubscribe()` → 新しいシーンの `attachInputs(keyboard, touch?)` を呼ぶ。

シーン別マッピング (本 Issue 時点):

| シーン | キー               | 動作                                                       |
| ------ | ------------------ | ---------------------------------------------------------- |
| Title  | `1`                | シングル開始 (= single へ navigate)                        |
| Title  | `C`                | 「つづきから」(再開可能なセーブがあるときだけ、その state で再開。Issue #133) |
| Title  | `2`                | バトル開始 (= battle へ navigate)                            |
| Title  | `3`                | 設定 (= options へ navigate, Issue #85)                    |
| Title  | `Escape` / `Enter` | 終了 (ブラウザでは no-op) / シングル開始                   |
| Options | `Escape`          | タイトルへ戻る (= title へ navigate)                       |
| Options | `Enter` / `Space` | サウンド切替 (`SoundManager.toggleMute()`)                 |
| Options | `1`                | サウンド切替 (`SoundManager.toggleMute()`)                 |
| Options | `2`                | 言語切替 (Issue #183)                                      |
| Single | `← → ↓ ↑ P R`      | 既存の GameScene と同じ。タッチも有効                      |
| Single | (gameover) | 最終盤面の上に ResultScene をオーバーレイ表示 (画面遷移はしない, Issue #150) |
| Battle | P1 `A D S W Q E` / P2 `← → ↓ ↑ , .` / `P R` | キーボードは両プレイヤー操作可 (1 つのキーボードで 2 人プレイ, Issue #49)。タッチも両プレイヤー操作可 (画面中央のテリトリー分割, Issue #142 / #144)。`P` は両盤面ポーズ、`R` は両盤面リスタート (Issue #87) |
| Result | `R` / `Enter`      | onRestart (シングルなら startSingle、バトルなら startBattle) |
| Result | `Escape`           | onTitle (タイトルへ navigate)                              |

`KeyboardCommand` に Issue #21 で `select1` / `select2` / `cancel` / `confirm` を追加。
タイトル/リザルトの選択や戻る操作に使う。Issue #84 で `hardDrop` コマンド (キーボード `↑` / テンキー・数字キー `8`、タッチの上スワイプ / 上タップ) とテンキー・数字キーの空間マッピングを追加した (これは当時の履歴で、当時はマッピングが `KeyboardManager` 内で完結し、`left` / `right` / `drop` / `hardDrop` に変換されてからシーンへ届いていた。現行では Issue #363 でタッチの上下スワイプは撤去され、ソフトドロップは `dropStart` / `dropEnd` の対コマンドになっている)。タッチの基準矩形 provider も `setActiveScene` がシーンごとに差し替える (詳細は「タップ基準矩形 provider」参照)。Issue #85 で `select3` (キー `3`) を追加し、
タイトルで「設定」を開くのに使う。設定画面 (`OptionsScene`) は BGM を切り替えず、
`setActiveScene('options')` は `playBgm` を呼ばない (タイトルの `bgm-title` が鳴り続ける)。
Issue #133 で `selectContinue` (キー `C`) を追加し、タイトル画面で再開可能なセーブがあるときだけ「つづきから」を発火するのに使う (セーブが無いときは何もしない)。

**ResultScene の入力猶予期間 (Issue #83)**: リザルトはゲームオーバーと同瞬間に表示され、プレイ中の連続タップがそのままボタンに当たると意図せず遷移してしまう。そのため `ResultScene` は表示開始から `RESULT_INPUT_GRACE_MS = 1000` ms の間、操作行の `pointertap` と `attachInputs` の全コマンドを無視する (自動遷移は無い。猶予中は全行 alpha 0.35 の無効表示とし hover ハイライトを出さない (Issue #197) が、ポインタが乗っている状態自体は保持され、猶予が明けた時点で乗っていれば hover 表示が即座に反映される (Issue #226))。表示開始時刻はコンストラクタで記録し、時刻ソースは `ResultSceneOptions.now` で DI できる (既定 `performance.now()`、`BoardRenderer` / `WaterSurface` と同じ流儀)。シングル / バトルとも同じ `ResultScene` を使うため追加配線は無く、`main.ts` の `showResult` は `now` を渡さない (既定で動作)。

## あそびかた画面 (Issue #365)

タイトル画面に「あそびかた」の入口を新設し、タップで開く操作説明ページ (あそびかた画面) を追加した。説明は言葉に依存しない白線画の図 (11 コマ) で示す (承認済みモックに基づく実装)。

- **タイトル入口**: 生成メニュー素材に howto を追加した (`tools/make-title-assets.py` の `MENU_ITEMS` に `("howto", "あそびかた", "HOW TO PLAY")`、`title-menu-{ja,en}-howto.png`。再生成で既存素材がバイト単位で不変であることを確認済み)。`plates.ts` の `TitleMenuKind` / URL 表 / テクスチャ表 / `TITLE_MENU_INK` (実測: ja 216/59、en 195/49) に他行と同じ流儀で登録する。TitleScene では常設スタックとは独立した画像行 (`howtoEntry`) として構築し、配置は純粋関数 `titleHowtoRowCenterY` (スタック先頭行 — セーブがあるときは「つづきから」、無いときは「シングル」— の 1.5 ピッチ上) が決める。右端揃え・タップ幅 `max(320, 実効表示幅)`・hover tint / 下線は `placeMenuImageEntry` の流儀そのまま。メイン段でのみ表示し、言語切替 (`refreshLanguage`)・リサイズ (`applyLayout`)・「つづきから」有無 (`setContinueAvailable`) に追随する。BEST 読み出しのアンカー (`titleBestReadoutPosition`) は変更していない。タップは `TitleAction` の `'howto'` として `main.ts` の `onTitleAction` が受け、`'howto'` シーンへ遷移する。
- **あそびかた画面 (`HowToScene`)**: OptionsScene の構成に倣う独立シーン (誌面座標 (1500, 1200)、portrait 対象)。背景はタイトルルームのプレート (向きで切替)。パネルは実行時生成の Canvas テクスチャ 1 枚: 背景プレートをビュー全体への cover 配置のままパネル範囲だけ切り出して blur (14px) を掛け (背面ぼかしはパネル範囲にだけ効く)、半透明の黒 (alpha 0.52) を重ね、四辺 12% のフェザーを destination-in で焼く。ビュー寸法と背景テクスチャが変わったときだけ再生成する。図は確定版シート `src/assets/howto-diagram.png` (2304×3072、透明背景、白線画 11 コマ) をパディング 28px 付きで中央に置き、四辺 7% のフェザーアルファマスク (実行時生成) をスプライトマスクとして掛け、グリッド線の端がシート縁に届く前に溶けるようにする。配置は純粋関数 `howtoLayout` が決める。左上に `BackButton` (既定オプション、辞書キー `backButton`) を置き、タップ / Esc でタイトルへ戻る。図は言語共通で、戻りラベルは BackButton が自前で言語変更を購読する。Canvas 生成が使えない環境ではパネルは素の半透明黒矩形へ、図はマスクなしへ倒れる (装飾レイヤーの契約)。
- **配線 (`main.ts`)**: `SCENE_TRANSFORMS` に howto を追加し、生成・配置・`registerScene`・`setActiveScene('howto')` での `attachInputs` 付け替え・リサイズ時の `applyLayout` (自シーンのゲーティングで決まるビュー寸法) を options と同じ流儀で配線する。BGM は切り替えない (タイトルの bgm-title が鳴り続ける)。フッターはタイトル画面だけの表示のため、あそびかた画面では出ない。

## バトルモード (Issue #21)

`BattleScene` は 2 個の `PlayerBoard` を横並びに配置する。両プレイヤーは独立した `GameState` (= 同じお題から `buildGameStateFromPuzzle` を 2 回呼ぶ) を持ち、物理・連鎖・スポーンを並行に進める。

### バトルの共有配布列 (Issue #147)

バトルの配布は、各盤面が独立に `Math.random` を引くのではなく、マッチシードから決まる 1 本の共通列を両盤面が引く形にした (ルール面は rules.md「バトルモード」の配布の公平性を参照)。実装は純粋モジュール `src/game/sharedSequence.ts` (PixiJS / DOM 非依存、`GameState` には関数を持ち込まない):

- **シード付き PRNG**: `mulberry32(seed)` が `[0, 1)` の決定論的な列を生成し、`createSharedStream(seed)` がその値をキャッシュ配列として保持する共有ストリームを作る。
- **消費者別カーソル (インデックス方式)**: `createConsumer()` が返す rng 関数は消費者ごとに独立したカーソルを持ち、その消費者が n 回目に引く値は共通列の n 番目の値と常に一致する。消費速度の差で相手の列がずれることはない。`reset(seed?)` は生成器とキャッシュを作り直し、全消費者のカーソルを 0 へ戻す (既存の消費者関数そのものは使い続けられる)。
- **2 本のサブストリーム**: `createBattleSharedStreams(matchSeed)` は、マッチシードから `deriveStreamSeed(matchSeed, index)` (splitmix32 系の整数ミックス) で派生した別シードで、ピース列 (index 0) とお邪魔値列 (index 1) を作る。両者は独立で、お邪魔の受け取りがピース列をずらすことも、ピースの引きがお邪魔値列をずらすこともない。お邪魔については「各プレイヤーの n 個目の値 = 相手の n 個目の値」が成り立つだけで、個数・タイミングは従来通りプレイ由来のままである。

配線は `BattleScene` が所有する:

- コンストラクタで共有ストリーム一式を作り、ピース列・お邪魔値列それぞれから P1 / P2 用の消費者を 1 本ずつ生成して固定する。各 `PlayerBoard` へはピース列消費者を `spawnRng` (連鎖後の `spawnNextBlock(state, this.spawnRng)` の補充用)、お邪魔値列消費者を `rng` (`garbageReceived` の値決め用) としてコンストラクタオプションで渡す。配線はコンストラクタオプションのみで行い、盤面生成後の差し替えはしない (共有ストリームの巻き戻しは消費者関数を保ったまま `reset` で行うため、配り直し自体が不要)。シングルプレイではどちらも既定の `Math.random` のままで、挙動は従来と変わらない。
- **マッチシードのライフサイクル**: シードは `BattleScene` コンストラクタで決まる (`options.matchSeed`、未指定なら `generateMatchSeed()` = `Math.random` 由来の 32bit 整数。テスト等で固定した場合は引き直さない)。新規バトルでは `main.ts` の `startBattle` が `battleScene.beginNewMatch()` → `battleScene.spawnInitialBlocks(s1, s2)` → `battleScene.initWithStates(s1, s2)` の順で呼ぶ: `beginNewMatch()` が (固定時を除き) シードを引き直して `resetBattleSharedStreams` で両ストリームを先頭へ戻し、`spawnInitialBlocks` が各盤面のピース列消費者で初期スポーンを引くことで、両者の最初のピースと Next キュー補充が同一内容になる。初期盤面と初期 Next キュー自体は従来通り `buildGameStateFromPuzzle` がお題から決定論的に作るもので、両者で同一である。
- **リスタート (R)**: `BattleScene.restart()` は `build()` 成功後にだけ `resetBattleSharedStreams(sharedStreams, matchSeed)` で **同じマッチシード** のまま両ストリームを巻き戻し、各盤面の消費者で初期スポーンを引き直してから `initWithStates` する。したがって開始時と同一の初期盤面・同一の配布列が配り直される (新規開始のシード引き直しとは異なる)。
- **永続化との関係**: バトルの state は永続化されない (保存・復元・codec はシングルプレイ専用で、`src/persistence/*` にバトルの扱いは無い)。そのため復元時に配布列の途中位置を再現する必要は無く、codec に列の位置を持たせる仕組みは持たない — これが「復元経路で列の位置をどう保つか」という設計上の問いへの回答である。

### お邪魔ブロック送信 (MVP)

```
PlayerBoard.startChainSequence
  └─ runChain({ onClear: (positions, chainLevel) => {
         emitClearBubbles(positions)
         pendingGarbageOut += floor(positions.size / 3)
         callbacks.onChain(cleared, chainLevel)  // S13: ChainRunner から chainLevel を直接受け取る
     }})
BattleScene.transferGarbage(from, to)  ← onChain で呼ばれる
  └─ to.garbageReceived(from.consumePendingGarbage())

PlayerBoard.garbageReceived(count)
  └─ 盤面へは書かず、受け側の保留キュー (pendingGarbageIn) に値を確定して積む
PlayerBoard.startChainSequence (受け側のターン境界)
  └─ 自分の連鎖解決後・次スポーン前に保留お邪魔を盤面へ落下 → 連鎖解決 →
     確定盤面でのみ水面判定 (はみ出し残存 / 未配置お邪魔残存で gameover)
```

- レート: 連鎖 1 段の消去数の `floor(N / 3)` を相手に送る (= 3 個消すごとに 1 個降る)。
- 送信タイミング: `onChain` フックは連鎖の各段で呼ばれるので、連鎖中じわじわ相手に降っていく絵になる。
- 内容: 1..6 の値 (= ターゲット `7` は送らない。テンポを崩さないため)。バトルでは値は共有お邪魔値列の消費者 (`PlayerBoard` の `rng`) から引く (Issue #147、上記「バトルの共有配布列」参照)。値は受け取り時に確定し、保留表示と実際の落下で一致する。
- 保留キュー (Issue #83、ぷよぷよ式): `pendingGarbageIn` は PlayerBoard のランタイム状態で、運用上のキューはこちらが実体 (`pendingGarbageOut` と同じ扱い)。Issue #145 以降は、合算キュー (本キュー + settle 残分) が `GameState.pendingGarbage` へ同期され codec の対象にもなるため「GameState に入れない・codec の対象外」ではなくなった (モデル側の参照元・同期タイミング・codec の扱いは上記「空中回転の検証拡張 (Issue #145)」参照)。`initWithState` では state が保持分を持っていればそれを引き継ぎ、無ければ空で始める。保留中は盤面セルではないため着地・連鎖・水面の各判定に関与しない (関与するのは回転の検証のみ、Issue #145)。受け取りは終端状態 (gameover / cleared) でのみ無視し、連鎖中・ポーズ中でも破棄しない。
- 落下の配分: キューの順に列 0, 1, 2, … を巡回して 1 個ずつ割り当て、各列のスタック最上部に着地させる決定的方式。満杯列で入らない分は未配置として保持し、お邪魔連鎖の重力で空きができれば再配置する (配置試行は保留総数 + 1 回までの有界ループ)。
- settle の対象範囲: `settlePendingGarbage` は開始時点の保留分のみをスナップショットとして対象にし、settle 自身の連鎖中に `garbageReceived` で届いた分は対象に含めず保留キューに残して次のターン境界へ持ち越す。新規到着分は配置試行されていないため未配置には数えない。
- 表示: `BoardRenderer.setPendingGarbage` で同期し、水面のすぐ上 (row -1) に受け取り順で並べ、列数超過分は 1 段ずつ上へ折り返す。落下中ブロックより先に描くため、保留表示は落下ブロックの下に重なる。

### 勝敗判定

- `gameover` (= 水面ルール: はみ出しブロックが連鎖確定後も残った、Issue #71): **相手の勝ち**。勝敗はこれのみで決まる (Issue #83 で cleared 勝利を撤去し一本化)。
- どちらかが確定したら `settled = true` で以後のコールバックを抑止する。
- **引き分けは扱わない** (Issue #60 で `onDraw` 撤去)。2 盤面の終了通知は単一スレッドのイベントループ上で必ず逐次発火し、先に走った継続が `settled` を立てて先着で勝者を確定する。「同一フレーム同時終了」は構造的に観測不能なため、引き分け分岐は決して発火しない dead code になる (詳細は `BattleScene.ts` 冒頭コメント)。

### 本 Issue ではやらないこと

- (解消済み) P2 のキーバインド: Issue #49 で 1 つのキーボードでの 2 人プレイとして実装した (P1 = WASD + QE、P2 = 矢印キー + `,` / `.` (Shift 併用の `<` / `>` も同じ)。KeyboardManager のバトル専用チャンネル経由で各盤面へ振り分ける)。
- 連鎖段数に応じた送信量の重み付け (今は単純な `floor(N/3)`)。
- 連鎖カウント表示・バトル専用 UI (P1/P2 のスコアパネル等)。

## 音 (Issue #22)

ゲームの音は `src/audio/SoundManager.ts` の `SoundManager` クラスに集約する。
重い音声ライブラリ (Howler / Tone) は導入せず、`HTMLAudioElement` と
`AudioContext` の最小組み合わせで実現する。

### 設計の前提

- **アセットが無くても落ちない**。`Audio` の `error` イベントは黙って無視し、
  ブラウザコンソールの 404 警告だけが出る。実音は `public/sounds/` に随時投入する。
- **着水音 `block-splash` は実音サンプル (Issue #165)**: `block-splash-{1,2,3}.ogg`
  から再生ごとに `pickVariation` (注入乱数 `random`) で 1 本選び、
  ±`PITCH_JITTER` のピッチ係数を付けて鳴らす。読み込み・再生の失敗
  (`error` イベント = 404 / デコード失敗、`play()` の reject = autoplay 拒否、
  `new Audio` の例外、Audio 不在) は、HTMLAudio 経路では従来の合成音
  `playSplash` にフォールバックする (1 再生につき最大 1 回)。Issue #313
  以後は、バッファ準備済みなら Audio 不在でも WebAudio サンプルが鳴り、
  その場合はフォールバックしない。
  フォールバック先の合成も AudioContext が無い・suspended なら無音になるだけで
  例外は出さない。素材の出所・ライセンスは `sounds-src/README.md`。
  なおバリアント出し分け + ピッチ揺らぎ自体は Issue #302 で全ファイル SFX
  キーへ一般化した: 本数テーブル `SFX_VARIANT_COUNTS` に N ≥ 2 が登録された
  キーは `{key}-{1..N}.ogg` から選び揺らぎを付けて鳴らすが、現在登録があるのは
  `block-splash` (3 本) のみで、未登録のキーは `{key}.ogg` の単一ファイル再生、
  合成フォールバックも `block-splash` のみ (他キーは失敗時無音)。BGM は対象外。
- `block-land` と `block-clear` は WebAudio 合成で
  鳴らす (Issue #106 / #131、`src/audio/sfxSynth.ts`)。ogg 実音が無いこの
  2 キーはファイル再生だと無音になるためで、AudioContext が作れない環境では
  従来のファイル再生にフォールバックする。パラメータ計算は rand 注入可能な
  純粋関数 (`glassLandParams` / `glassCrackParams` / `splashParams`) に分離する。
  着地音は硬いガラスの「カラカラ」(2.4〜3.3 kHz の非調和パーシャル + 短い
  ノイズクリック + 30〜70 ms 遅れの副打撃)、消去音はヒビの「パリッ」
  (2.5〜4.5 kHz バンドパスの極短ノイズバースト + 追随バースト + 薄い共鳴
  スナップ)、着水音 (フォールバック時の合成) は水の「ぽちゃん」(下降スイープする正弦ブリップ +
  ローパスした柔らかい水しぶきノイズ、0.15〜0.35 s)。
- **バリエーション機構 (Issue #131)**: 合成音 (着水音のサンプル選択も同じ `pickVariation` を使う) は全て、再生ごとに (1) 各サウンドが
  持つ 3 つのバリアント (キャラクタープリセット) から 1 つをランダムに選び、
  (2) 微妙なピッチ係数を全周波数へ乗算する。選択は共通ヘルパー `pickVariation`
  が担い、ピッチ帯域は `PITCH_JITTER = 0.04` (±4%) が唯一の定義。バリアント内
  でも従来通り連続ジッタが効くため、同じ音は二度と鳴らない。パラメータの
  再調整は `sfxSynth.ts` の純粋関数 (`glassLandParams` / `glassCrackParams` /
  `splashParams`) とバリアント表 (`GLASS_LAND_VARIANTS` /
  `GLASS_CRACK_VARIANTS` / `SPLASH_VARIANTS`)、`PITCH_JITTER` だけで完結する。
- **ファイル SFX の再生経路 (Issue #313)**: HTMLAudio (`new Audio(src)` →
  `play()`) は再生のたびに取得・デコードが走り発音が遅れるため、ファイル
  SFX は `SampleBank` (`src/audio/sampleBank.ts`) の WebAudio バッファ再生を
  優先する。バンクは URL をキーに `fetch` → `AudioContext.decodeAudioData`
  で事前デコードした `AudioBuffer` をキャッシュし、再生は
  `AudioBufferSourceNode` + `GainNode` を `ctx.currentTime` に即時
  スケジュール (`start(ctx.currentTime)`) するため、スケジュール遅延は
  ゼロ (発音は次のレンダークォンタムから)。ピッチ揺らぎは
  `playbackRate` = ピッチ係数で付け、ピッチと速度が連動する点は HTMLAudio
  経路の `preservesPitch = false` + `playbackRate` と等価。`unlock()` で
  `block-splash` の全バリアント (実効本数、既定 3 本) のプリロードを開始し、
  他のファイル SFX は初回再生時にロードを開始して次回から WebAudio 経路に
  乗る (初回は従来の HTMLAudio 経路)。WebAudio 経路を使うのは
  `ctx.state === 'running'` のときだけ (合成音と同じ規則)。ロード失敗
  (404 等) はバンクに失敗時刻付きで記録して再試行を抑止するが、抑止は
  恒久ではなく `FAILED_RETRY_INTERVAL_MS` (30 秒) 経過後は 1 回だけ
  再試行を許可し、再失敗したらまた間隔を空ける (恒常 404 でも fetch は
  最大で間隔に 1 回まで)。無音化は従来通り HTMLAudio 側の `error` 黙殺に
  委ねる。`fetch` / `decodeAudioData` / `createBufferSource` のいずれかが
  無い環境ではバンクのロードは黙って無効化され、加えて `createGain` が
  無い環境ではバンクの再生が常に失敗扱いになるため、いずれの場合も
  再生は従来経路になる。BGM (HTMLAudio の
  ループ / クロスフェード) と合成音は対象外で不変。PixiJS とも独立のまま。
- SFX は同時再生に耐える (WebAudio 経路は再生ごとに
  `AudioBufferSourceNode`、HTMLAudio 経路は `new Audio(src)` を毎回作る。
  短いので片付けは GC 任せ)。
- BGM は 1 個の `HTMLAudioElement` を使い回し、`fadeMs` を渡せば `volume`
  補間でクロスフェード。
- `unlock()` を初回ユーザー操作 (pointerdown / keydown / touchstart) で呼ぶと
  Safari/iOS のオートプレイポリシーを解除できる (`AudioContext.resume()`)。
- ミュート状態は `localStorage` (key: `amanuma:muted`) に永続化、
  `setMuted`/`toggleMute` 時に自動保存。
- PixiJS のリソース管理とは独立。シーン遷移で勝手に停止されない。

### SFX / BGM キー一覧

`SoundManager` のキー (= `public/sounds/{key}.ogg` のファイル名)。

#### SFX (短い効果音)

| key              | 発火タイミング                                                   |
| ---------------- | ---------------------------------------------------------------- |
| `block-land`     | `PlayerBoard` の着地処理 (= 積層への着水時)。WebAudio 合成 (Issue #106) |
| `block-spawn`    | `PlayerBoard` のスポーン処理 (= 新ブロック投入時。視覚スプラッシュは水面通過時の `onEnterWater`, Issue #68) |
| `block-splash`   | `PlayerBoard` の着水処理 (水面通過時、`onEnterWater` と同じラッチでピースごとに 1 回。ハードドロップ経路も同じ、復元直後の水中ブロックでは鳴らない)。実音サンプル 3 本から出し分け + ピッチ揺らぎ、失敗時は合成 (Issue #165) |
| `block-clear`    | `runChain` の `onClear` (連鎖各段の消去音)。WebAudio 合成 (Issue #106) |
| `chain-up`       | 2 連鎖目以降に `block-clear` と重ねて発火                        |
| `puzzle-cleared` | バトル win 時 / タイムアタックのクリア確定時 (`PlayerBoard`、Issue #148 で cleared 遷移が復活) |
| `game-over`      | `state.status = 'gameover'` 遷移時 / バトル lose 時                |
| `ui-select`      | タイトル / リザルトのボタン操作 + キーボード confirm/cancel など |

#### BGM (シーンごとに切替)

| key          | シーン      | loop         |
| ------------ | ----------- | ------------ |
| `bgm-title`  | TitleScene  | ✓            |
| `bgm-game`   | GameScene   | ✓            |
| `bgm-battle` | BattleScene | ✓            |
| `bgm-result` | ResultScene | ✗ (1 度きり) |

`setActiveScene(key)` の中で `sound.playBgm(...)` を呼んで切り替える。
同じ key が既に再生中なら `playBgm` は no-op で、上書き fade による音量の暴れを防ぐ。

### ミュート UI

Issue #134 で右上の `MuteButton` オーバーレイは撤去した。音の ON/OFF の
見える UI は設定画面 (`OptionsScene`) のサウンド行のみで、M キーの
ショートカットも同じ `SoundManager` 状態を切り替える。どちらからの
変更も `SoundManager.onMuteChange()` で設定画面の表示に追随する。

### 戻るボタン (Issue #134)

`src/scenes/BackButton.ts` の `BackButton` (PIXI Container 派生) を
**`app.stage` 直下** (= `SceneManager.world` の外) に配置する。ビュー左上に
固定で、配置は `layout.ts` の純粋関数 `backButtonPosition` が決める。
表示はゲーム画面 (シングル / バトル) のアクティブ時のみ (`setActiveScene`
が可視を切り替える)。タイトル画面には出さない。リザルトとリプレイには
リザルトには各シーン自身の「タイトルへ」、リプレイには「もどる」
(左上、同じ BackButton コンポーネントのシーン内インスタンス、
Issue #235。リプレイの行き先は Issue #343 で結果画面になった)、
設定には「もどる」が既にあるため、
そちらにも出さない。BackButton は Issue #235 でラベルキー・ラベル幅・
判定幅をオプション化し、`setEnabled` で入力猶予中の無効化も担う。

- 見た目は素のテキスト「もどる」(タイトル / 設定の行と同じ共有クリック
  可能スタイル (Issue #198: 太ゴシック・20px・letterSpacing 0)、
  hover でグロー + 下線、タップ判定は高さ 46px の行全体)。
- タップは Esc (`cancel`) と同じ退出経路 (`exitGameToTitle`) を通る。
  退出は「破棄」ではなく「中断」である (Issue #342): タイトルへ移る
  前に進行中のランを一時停止する (`pauseIfPlaying`: playing のとき
  だけ paused にし、既に paused のランを再開側へ倒さない)。単一
  ticker は非アクティブなシーンの `update` も呼び続けるため、paused
  化が停止の実体になる (paused の間 `PlayerBoard.update` は描画のみで、
  進行と SE の発火が止まる)。非同期で進行中の連鎖・settle も止まる:
  `runChain` へ「対象 state が paused」を返す中断判定を渡し、ステップ
  境界 (消去前・重力前・重力ステップ間) で打ち切る
  (Issue #342 再レビュー M-1)。`settleAfterLock` と連鎖シーケンス
  継続側の中断判定 (`PlayerBoard.chainShouldStop`) はリザルト凍結
  でも止まるが、連鎖本体は凍結では止めない: 凍結中に進行中だった
  連鎖が完走し、その静定局面で対戦棋譜が検証されるのが Issue #150 /
  PR #171 の既存契約のためである。打ち切り時点で完了済みのステップの
  消去・加点は残り、未完了ステップの重力は途中までで止まるため
  セルが宙に残りうる (宙に残ったセルは盤面に残り、再開後の次の
  ロックで始まる連鎖が改めて判定する。ただし `runChain` の重力は
  消去ステップの後にしか走らないため、次のロックで消去が起きなければ
  接地せず残り続けるが、着地・消去判定には通常セルとして参加する
  ため進行不能にはならない)。判定は
  捕捉した state 自身の status を見るため、state 差し替え後の旧
  連鎖は QA83-33 の契約通り完走し、副作用だけが同一性ガードで
  抑止される (止まるのは同一 state のまま paused 化された場合だけ)。
  連鎖シーケンスの継続側も paused では終了判定・お邪魔 settle・
  水面判定・次スポーンを行わず、手のお邪魔蓄積を破棄して終わる。
  そのため中断局面は `fallingBlock=null` のまま保存されうるが、
  再開経路がスポーンを保証する: シングルの「つづきから」は
  `ensureFalling` が復元前に補充し、同一セッションのポーズ解除
  (P キー) は `togglePause` が連鎖非進行中・fallingBlock 無しの
  ときに回復スポーンする。P キーのポーズでも連鎖は同じ意味論で
  打ち切られ、解除後に回復スポーン + 通常プレイへ戻る (退出経路
  専用の停止フラグは設けない: 保存・復元される status と一本化
  する方が復元局面と不整合にならない)。バトルも同じ PlayerBoard
  機構で両盤面に効く。ticker の更新をアクティブシーンへ
  限る案は、タイトル常時更新 (Issue #64) とリザルトオーバーレイ
  (土台盤面の凍結表示) への影響が大きいため #342 では採用していない。
  シングルでは中断した局面を自動セーブと同じ条件
  (`isResumableStatus`: playing / paused のみ) で保存し、プレイ中の
  ランを黙って捨てない。保存先は Issue #133 の起動プラン
  (`planBootRestore`) が読む単一セーブスロット・同じ再開可能条件と
  同一なので、次回起動時にタイトル画面の「つづきから」候補になる。
  加えて #342 で、保存できた場合はその内容で保留候補
  (`pendingContinue`) を差し替えて `setContinueAvailable(true)` を
  呼び、同セッションのタイトルにも「つづきから」が出るようにした
  (再開は paused 局面の復元になり、ポーズ表示から再開する)。
  保存できない場合 (終端状態・保存失敗) は候補を差し替えず、
  以前の候補とセーブスロットがそのまま残る (現仕様として
  テスト観点 T342-27 で固定)。
  バトルにはセーブ機構が無いため保存しない
  (シングル側の既存セーブ・候補にも触らない) が、両盤面の一時停止は
  シングルと同様に行う。問題セッション中は従来どおり保存しない
  (Issue #169) が、一時停止は通常ランと同様に行う。

### キーボードショートカット

`KeyboardManager` に `mute` コマンドを追加。

| キー      | コマンド | 動作                        |
| --------- | -------- | --------------------------- |
| `m` / `M` | `mute`   | `SoundManager.toggleMute()` |

mute コマンドはシーン非依存で `main.ts` が直接購読する (画面遷移中でも常に効く)。

### アセット投入手順

1. 音ファイル (ogg / Vorbis, 44.1kHz, -q:a 6、モノラル公称 ≈110kbps 程度) を準備する。
2. `public/sounds/{key}.ogg` のファイル名で配置する。詳細は
   [`public/sounds/README.md`](../public/sounds/README.md) を参照。
3. ビルド不要 (Vite の static asset 経由)。リロードで反映される。

ただし合成対象の `block-land` / `block-clear` は ogg を置いても合成が優先
される (Issue #106 / #131)。ファイル再生に戻す場合は `sfxSynth.ts` 側の
対象キーから外すこと。`block-splash` は `block-splash-{1,2,3}.ogg` の
サンプル再生で、合成はそのフォールバック (Issue #165)。他の SFX キーでも
`{key}-{番号}.ogg` のバリアントが使えるが、ファイルを置くだけでなく
`SFX_VARIANT_COUNTS` への本数登録が要る (Issue #302、現在は `block-splash`
のみ登録済み)。

### 注入ポリシー (テスト容易性)

`PlayerBoard` / `GameScene` / `BattleScene` / `TitleScene` / `ResultScene` は
すべて `SoundManager` を **任意注入 (optional)** で受ける。テストや音不要のモードでは
`null` を渡せば音呼出は完全にスキップされる (`?.()` chain で no-op)。

### 後続 Issue で扱う予定

- 実音アセットの制作 (kako 声 / シンセ / 録音)。
- 連鎖段数に応じた `chain-up` のピッチ補正 (現状は同じ音を重ねる)。
- 音量スライダー UI (現状はミュートのトグルのみ)。

## ビーカーとライティング (Issue #31)

amanuma の盤面は四角い枠ではなく、**ビーカー (理科実験用ガラス容器) の中で行う水中落ち物パズル**である。
盤面 (BoardRenderer) の前後にレイヤーを挟むことで、ガラスの存在感と斜光を表現する。

### レイヤー順 (奥 → 手前)

`PlayerBoard.initWithState` 内で次の順に `addChild` する:

1. `BeakerFrame.getBackLayer()` — 内部の薄い青 (Cyan) overlay (alpha ~0.10) + 上下の擬似 gradient
2. `BoardRenderer` — 盤面のブロック (斜光ハイライト・影込み)
3. `WaterSurface` — 水面の sin 波 + 局所波紋 + 光の筋
4. `BubbleParticleSystem` — 泡パーティクル (land / clear)
5. `SplashDropletSystem` — 着水時の水滴しぶき (Issue #82)
6. `BeakerFrame.getFrontLayer()` — ガラスの輪郭 + 口のリップ + 反射ハイライト + 影

`BeakerFrame` は `Container` 派生だが内部に `back` / `front` を child として持たず、
それぞれを `getBackLayer()` / `getFrontLayer()` 経由で取り出し、呼び出し側 (PlayerBoard) が
レイヤー順を制御する。これにより BoardRenderer / WaterSurface / BubbleParticleSystem を
back と front の間に自由に挟める。

### ビーカー形状

`BeakerOptions` で形状を調整できる:

- 上辺 = `boardWidth`、下辺 = `boardWidth - taperPx * 2` の **口広・底細の台形**
- 口部分 (`y < 0`): `lipExtensionPx` だけ盤面より外に張り出した「リップ」(注ぎ口の簡略表現) を `lipHeightPx` の高さで描画
- 輪郭線色は `UI_PRIMARY` (Violet)、太さは 2 px

デフォルト: `wallThickness=6`, `taperPx=6`, `lipExtensionPx=12`, `lipHeightPx=8`。

### 斜光の方向 (左上から)

光源は **左上から斜めに** 当たっている想定で統一する:

- **ブロック (BoardRenderer)**: 上半分に薄い白ハイライト (alpha 0.10) + 全体に微弱な白ハイライト (0.08) + 下半分に薄い黒の影 (0.18)。DESIGN.md の Block Colors は変えず、alpha を控えめにして識別性を維持する
- **ガラス (BeakerFrame.front)**: 右側面の **内側** に縦の白ハイライトライン (alpha 0.3、boardHeight の 60%)、左側面の内側に薄い黒影 (alpha 0.2)、リップ上面に薄い白ライン
- **水面 (WaterSurface)**: 横方向にゆっくり振動する白の光の筋 (長さ = widthPx の 30%、周期 6 秒、alpha 0.35)。波紋とは別の常駐エフェクト

### Block Colors との両立

DESIGN.md の Block Colors はそのまま保つ。ライティングは **既存ブロックの上に半透明の重ね描き**
として実装されているため、識別性 (DESIGN.md「dark background 上で互いに区別可能」) は維持される。
ShaderFilter / displacement のような重い処理は本 Issue では使わず、Graphics の単純な重ねだけで構成する。

### テスト

- `BeakerFrame.test.ts`: コンストラクタ・getBackLayer/getFrontLayer・オプションのデフォルト・destroy 後の状態を検証
- jsdom 環境では Graphics の描画自体は走らないが、ライフサイクルと API シグネチャは十分カバーできる

## 後続 Issue で構築予定

- `#13` GameState 型定義と `initWithState` 実装
- `#14` お題（初期盤面）データ構造と読み込み
- `#15` PIXI.Graphics でボード・ブロック描画
- `#16` 水中物理プロファイル
- `#17` 着水エフェクト
- `#18` ブロック消去・連鎖ロジック (Promise チェーン)
- `#19` 水中爆発エフェクト
- `#20` キーボード・タッチ入力
- `#21` TitleScene / BattleScene / シーン遷移 (実装済)
- `#22` 音実装 (実装済、アセット投入は後続)

## フッター (訪問カウンタ・ビルド版)

`index.html` の `.footer-meta` (fixed・最下部・`pointer-events:none`) を `src/lib/visit-counter.ts` が埋める。canvas は viewport 高さいっぱいに広がるためレイアウトに参加させず重ねる。設定 (Nostalgic ID・本番ホスト名) は `VISIT_COUNTER_CONFIG` に集約。ビルド日は `build-date.ts` (JST) を `vite.config.ts` の `define` (`__BUILD_DATE__`) で注入。CSP は未設定のため connect-src 追加は不要。

フッターはタイトル画面でのみ表示する (#132)。表示切り替えはシーン遷移の一本道 `src/main.ts` の `setActiveScene(key)` に集約し、そこで `visit-counter.ts` の純粋関数 `isFooterVisibleForScene(key)` (`'title'` のときだけ true) と適用関数 `setFooterMetaVisible(...)` を呼んで `.footer-meta` 要素の `hidden` プロパティを切り替える。`.footer-meta` は `display: grid` のため、`src/index.css` に `.footer-meta[hidden] { display: none; }` を明示しないと `hidden` が負ける。このフッター全体の表示状態は、カウンタ span (`#visit-counter`) 自身の `hidden` (取得完了まで隠す・取得失敗時は非表示のまま) とは独立で、互いに触らない。カウンタの取得・表示の挙動 (#66) 自体は不変。

## ゲーム盤面コンテナの可視制御 (Issue #146)

シングル盤面 (`GameScene.board`) は SceneManager の world に直接載り、バトルの表示器 3 つ (各プレイヤーのスコア + 共有の経過時間) と両盤面は `BattleScene` コンテナの子である。これらの可視切り替えはフッター (#132)・戻るボタン (#134) と同じく `setActiveScene(key)` に集約する。当初は `gameScene.board.visible = key === 'single'` / `battleScene.visible = key === 'battle'` で対応するゲーム画面がアクティブな間だけ表示していたが、Issue #150 以降は純粋関数 `boardVisibilityForScene(key, overlayBase)` (`src/scenes/resultOverlay.ts`) が唯一の決定源で、リザルト表示中は土台の盤面も可視に含まれる (下記「リザルトオーバーレイと盤面凍結 (Issue #150)」参照)。

背景: 修正前は盤面コンテナの visible を制御する仕組みが無く、ゲーム未開始 (起動直後) の盤面は `placeSingleBoard` が盤面サイズ 0 で早期 return するため world 原点 (0, 0) に残り、タイトル画面のカメラ (world 原点を画面左上に写す) に盤面の子のニキシー管スコア表示だけが入り込んで、タイトルロゴの左に見えていた。表示器だけを隠す対症はせず、盤面コンテナ自体を隠すのが本筋である。配置系 (`placeSingleBoard` / `refreshLayout`) は visible を触らないため、リサイズ・再配置で隠れた盤面が非ゲーム画面に蘇ることはない。再現とコンテナ可視のシーンレベル回帰テスト ([C] 群) は `src/scenes/titleScoreLeak146.test.ts` に、配線側の静的ガード (T146 [S] 群) は `src/main.test.ts` に固定した。

## 棋譜 (Issue #168)

バトル 1 回分を「初期局面 + 全着手の時系列」として記録・共有・再生するサブシステム。セーブ/継続用の codec (`src/persistence/gameStateCodec.ts`) が「再開用の局面スナップショット」なのに対し、棋譜は共有・検証・再生を目的とする別形式で、正典は YAML (形式仕様は `docs/kifu.md`)。

- **純粋モジュール群 `src/kifu/`**: 形式 v1 の型 (`types.ts`)、盤面エンコード (`boardCodec.ts`、お題定義と同じ文字列表記)、依存追加を避けて手実装した YAML 最小サブセットのエミッタ/パーサ (`yaml.ts`、検証付きで不正入力は `KifuParseError`)、記録の組み立て (`recorder.ts` の `KifuRecorder`)、再シミュレーションと照合 (`replay.ts` の `simulateKifu` / `verifyKifu`)、ダウンロード補助 (`download.ts`)。いずれも PixiJS / DOM 非依存 (ダウンロードの実発火を除く) で、`record → YAML → parse → record` の往復同一性をテストで固定している。
- **記録の配線 (観測専用)**: `PlayerBoardCallbacks` に観測フックを 4 つ追加した — `onPieceLocked` (両ロック経路から固定できた場合にだけ連鎖開始前に 1 回、アンカー列・行付き)、`onNoOpLockSequence` (ロックが全体 no-op でも起動する連鎖シーケンスを 1 手として記録する)、`onPieceSpawned` (スポーン = 前の手の確定境界)、`onGarbageDropped` (ターン境界の settle 試行ごとに、その試行で盤内に入った配置 (値 + 列))。連鎖の消去は既存の `onChain` をそのまま使い、お邪魔送信量は `BattleScene.transferGarbage` が実際に転送した個数を観測する。レコーダは `GameScene.initWithState` / `BattleScene.initWithStates` で開始し、`main.ts` の `showResult` 経路で各シーンの `finishKifu()` により確定する。バトルの `finishKifu` は、決着時に連鎖中の盤面があると確定を遅延させ、両盤面の静定 (`PlayerBoard.whenChainSequenceQuiescent`) を待ってプレイヤーごとに局面を捕捉・封緘 (`KifuRecorder.sealPlayer`) してから確定し、`onKifuRecord` 経由で `ResultScene.setKifuActions` に後付けする。配線はゲームの挙動・タイミング・乱数消費に影響しない (お邪魔の値はゲームが既に決めたものを読むだけ)。
- **お邪魔配置の共有化**: 再生でも実プレイと同じ配置規則が必要なため、お邪魔の落下・再配置処理を `PlayerBoard` から純粋関数 (`src/game/garbage.ts`) へ抽出した。1 個の着地計算は `placeGarbageValueAtColumn` に一本化し、実プレイの settle はキューの列巡回を担う `dropGarbageValues` 経由で、棋譜再生は記録された (値, 列) を直接渡して、それぞれ使う。棋譜の `garbageDropped` は試行 × `[値, 列]` で配置そのものを記録する (値だけでは、配置できなかった値がある手で再生の列割り当てが実プレイとずれるため)。
- **再生**: `simulateKifu` は初期盤面から `GameState` を再構築し、着手ごとに記録された最終セル配置を記録のアンカー列・行へ直接置いて `lockFallingBlock` → `settleAfterLock` (Issue #143) → `runChain` の順 (PlayerBoard のロックパスと同一順序、待機時間は全て 0) で適用し、その手の `garbageDropped` の試行ごとに記録された (値, 列) を `placeGarbageValueAtColumn` で落として試行間に連鎖を解決する (実プレイの settle ループと正確に対応)。タイムアタック (Issue #148) では 777 は通常の消去として連鎖を最後まで解き、連鎖完了後 (および settle 後) に実プレイと同じゲート付き判定 (`isTimeAttackCleared`) でクリアを再現する。お邪魔送信量は実プレイと同じ純粋関数 `garbageCountForMoveScore` (Issue #166 のしきい値ラダー) で手の合計スコアから再計算する。着手ごとに全プレイヤーの局面スナップショット (ディープコピー) を残し、`verifyKifu` が再計算した cleared / chains / score / garbageSent (バトルのみ) / garbageDropped・最終盤面・最終スコアを記録と照合する。
- **再生画面とリザルト配線**: `ReplayScene` は `SceneManager` に登録された読み取り専用シーン (誌面座標は上記「シーン構成」の表参照) で、スナップショット列を `BoardRenderer` で表示し、`REPLAY_STEP_INTERVAL_MS` (800ms) ごとの自動送りと ←/→ キー (または confirm) でのステップ移動、Esc / 左上の「もどる」(BackButton 扱い、Issue #235) で終了できる。終了先は Issue #343 以降タイトルではなくこの対局の結果画面で、`main.ts` の `exitReplayToResult` が土台ページへ `navigateTo` + `setActiveScene('result')` して同じ `ResultScene` インスタンスへ戻す (結果オーバーレイはリプレイ突入時に破棄されず、`setActiveScene` の破棄対象から `'replay'` が外れている。結果が保持されていない異常系ではタイトルへフォールバック)。ライブのゲームへの入力転送は行わない。手動のステップ移動 (右下スタックの「前へ」「次へ」行・キーボード ←/→ の共通ハンドラ) をすると自動的にポーズがかかり、その手に留まる (Issue #318)。自動送り自体は専用の前進処理でポーズ状態に触らず、再開は一時停止 / 再生行から行う。リザルト画面の行は「リプレイ再生」(キー `1`) のみで、`main.ts` の `showResult` が棋譜確定時のみ `ResultScene` へコールバックとして渡す (Issue #343 で結果画面の棋譜行は撤去)。棋譜ダウンロードはリプレイ画面に一本化されており、リプレイ画面の右下操作スタックの最上段に棋譜ダウンロード行 (「棋譜」/ KIFU、50px、i18n キー `kifuRow`) があり (Issue #318)、`main.ts` の `showReplay` が `replayKifuActionsFor(record).onKifuYaml` を `ReplayScene.setReplay` の第 3 引数で渡すため、ダウンロードはリプレイが読み込んだその対局のレコードから `downloadTextFile` + `kifuFilename` (`amanuma-kifu-YYYYMMDD-HHmm.yaml`) で行われる。ハンドラが渡されないリプレイでは行自体が出ず、ダウンロードは再生状態に触らない。
## リザルトオーバーレイと盤面凍結 (Issue #150)

決着 (シングルの gameover、タイムアタックのクリア / トップアウト、バトルの勝敗) の瞬間に別ページのリザルト画面へ自動遷移するのをやめ、最終盤面を残したままその上にリザルトを重ねて表示する。リザルトの内容 (見出し / スコア / 経過時間 / 勝敗、「もう一度」「タイトルへ」、Issue #97 のレイアウト) は従来の `ResultScene` のまま変えていない。変わるのは提示だけである。

- **オーバーレイの組み立て (`main.ts` の `showResult`)**: `navigateTo('result')` は呼ばずカメラは土台のゲーム画面 (single / battle) のページに留まる。`showResult` は暗転 (`Graphics`、色は `UI_BG`、alpha は `RESULT_OVERLAY_DIM_ALPHA = 0.55`) と新規の `ResultScene` を 1 つのオーバーレイコンテナに載せ、土台ページの位置へ置いて `SceneManager.world` に追加する。暗転はビュー全体を覆い、リサイズのたびに `layoutResultOverlay()` が描き直す。入力購読・BGM (`bgm-result`)・戻るボタン非表示は `setActiveScene('result')` の従来経路がそのまま担う。オーバーレイはリザルト以外のシーンへ移る際 (`setActiveScene` で `key !== 'result'` のとき) と次の `showResult` の冒頭で破棄する (`dismissResultOverlay`)。
- **離脱は明示操作のみ**: リザルトを離れるのはプレイヤーの「もう一度」(リスタート) /「タイトルへ」だけであり、タイマー等による自動遷移は無い (入力猶予期間 `RESULT_INPUT_GRACE_MS` も従来通り)。
- **盤面可視の一括判定 (`boardVisibilityForScene`)**: 純粋関数 `boardVisibilityForScene(key, overlayBase)` (`src/scenes/resultOverlay.ts`) が唯一の決定源で、Issue #146 の一括制御を拡張したもの。通常は対応するゲーム画面がアクティブなときだけその盤面が見え、タイトル / 設定では両盤面とも隠れる。`key === 'result'` のときだけ、土台 (`overlayBase`: 決着時点のアクティブシーンから `resultOverlayBaseFor` が決める `'single'` / `'battle'`) の盤面がオーバーレイの下に残って見える。土台でない側の盤面はリザルト中も隠れたままである。
- **レイアウトは土台基準**: リザルト表示中のビュー寸法・レイアウトモードは純粋関数 `layoutSceneKeyForResult(key, overlayBase)` で土台シーン基準に決める。土台がシングルなら従来のリザルト判定 (portrait 対象) と一致し、土台がバトルなら縦長ウィンドウでも横長ビューのまま両盤面の上に重なる。
- **盤面の凍結 (`PlayerBoard.freezeForResult`)**: 凍結は `status` を書き換えないランタイムフラグ (`frozenForResult`) で表し、解除は `initWithState` (リスタート / 新規開始) でのみ行う。凍結した盤面は `update` が描画のみになり、入力 API は全て no-op、fast-fall は解除され、経過時間も進まない。バトルでは `BattleScene` が決着時に両盤面へ `freezeForResult()` を呼ぶ: 敗者は終端 status で既に止まっているが、勝者は `status = 'playing'` のままなので、凍結しないとリザルトの裏で落下・連鎖・スポーンが続いてしまう。凍結中はお邪魔の受け取り (`garbageReceived`)・排出 (`consumePendingGarbage`) も no-op / 0 で、保留お邪魔の settle へも進まない。シングルの盤面は決着時点で終端 status (`gameover` / `cleared`) になっており、従来通り描画のみの経路に入る。
- **#143 の settle との接続**: ロック後 settle (`settleAfterLock`) の待機中に凍結が立った場合は、`ChainRunner` 側へ渡す `shouldStop` フック (`() => this.frozenForResult`) で settle を打ち切り、接地し切っていない盤面で消去判定 (連鎖) を開始しない。進行中だった連鎖の継続側も凍結を検知したら settle・水面判定・次スポーンへ進まずシーケンスを終える (自盤面の 777 達成の確定だけは凍結より優先する。Issue #108 の TD108-VS-05 の契約)。なお実行中の `runChain` 自体は割り込まれない: 進行中の連鎖ステップは残りの消去・重力ステップまで完走し、止まるのはその後の継続処理 (お邪魔 settle・水面判定・次スポーン) だけである。お邪魔 settle 内部の連鎖についても同じで、凍結後に次イテレーションの再配置へは進まない。
