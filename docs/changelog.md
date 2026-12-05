# 開発履歴・変更ログ

## Phase 3.8: レイアウト調整・空中フェーズ間隔 (2026-12)

- ビーカーを画面下端に寄せた (#75)
  - ゲーム画面 (シングル / 対戦) の縦配置を上下中央寄せから下端アンカーに変更し、プレート写真の見た目の底面から画面下端までの余白を `BEAKER_BOTTOM_MARGIN_PX = 16` px と定義した (変更前は約 34.8px、盤面矩形基準の死にスペースは約 85px → 約 66.2px)。配置計算は `src/scenes/layout.ts` の純粋関数に集約
- 縦持ちは 1 人用レイアウトにした (#75)
  - 縦長ウィンドウでシングルプレイ中のみ、ビューが縦フレーム 420×740 になり、盤面 + Next パネルが等倍のまま縦レイアウトで表示される。タイトル / 対戦 / リザルトは従来の横長表示を維持
- 空中フェーズのブロックと水面の間隔をちょうど 1 ブロック分にした (#75)
  - `SPAWN_ROW` を -1 → -2 に再定義 (ブロック底面 = board y=-1、水面との間隔 1 セル = 48px)。セーブ形式・復元導出 (`row <= SPAWN_ROW` ⇒ 空中フェーズ) は定数参照のため不変
  - 空中区間 (中心が水面より上) は浮力・抵抗なしの自由落下 (加速度 18 row/s^2) にし、着水まで約 0.41 秒の短い落下にした
- Versus の 2 盤面の間隔を広げた (#75)
  - 盤面間隔を 64px → 96px (`VERSUS_BOARD_GAP_PX`)。中央寄せの単位を盤面のみ (544px) から P2 の Next パネルの張り出し込みのコンテンツ全体 (628px) に変え、左右マージン 86px ずつで中央配置にし、中心の 26px ずれを解消。配置計算は `layout.ts` の `versusLayout` に集約
  - P1 の Next パネル横の空きは 52px → 84px になり、英語ラベル「ON DECK」(61.9px 幅) を置いても P2 盤面まで 22.1px のクリアランスが残る


## Phase 3: PixiJS 移植 + 水中リデザイン (2026-05)

旧 Phaser 版「スリーセブン」を PixiJS v8 ベースの水中落ち物パズルに刷新。
Issue #10 を親に、#11〜#23 / #29 / #31 の連続 PR で実装。

### 環境整備
- React 18 / Phaser 3 / Tailwind CSS 4 を撤去し、PixiJS v8 + Vite + TypeScript の最小構成に (#11)

### 型基盤
- `GameState` / `BlockValue` / `BoardCell` / `FallingBlock` 型と `initWithState` 設計 (#13)
- お題 JSON データ構造 + `PuzzleRotation` ローダー (検証つき、throw せず Result 型) (#14)

### 描画
- `BoardRenderer` で PIXI.Graphics + Text プール (#15)
- DESIGN.md セクション 2 (Block Colors) を 1〜7 にマッピング、Inter フォント
- Canvas 外周に DESIGN.md 準拠の violet border + glow (#29)
- `BeakerFrame` でビーカー silhouette + 水中の青み + 斜光ライティング (#31)

### 物理・ゲームロジック
- 水中物理 (重力 18 row/s² / 浮力 6 row/s² / 粘性減衰係数 1.6 [1/s]) を semi-implicit Euler で (#16)
- 消去・連鎖 (合計 7、7 は 3 つで消える) を Promise チェーンで (#18)
- Vitest 導入 + board / randomBlocks / ChainRunner のテスト

### エフェクト
- `BubbleParticleSystem` 基盤、`WaterSurface` (sin 波 + 局所波紋 + 光の筋)、`BoardRenderer.shake` (#17)
- 消去時の `clear` バリアント泡 (水面に向けてゆっくり上昇) (#19)

### 入力・シーン
- `KeyboardManager` (←→↓PRM + 1/2/Enter/Esc) + `TouchManager` (画面分割タップ + 下スワイプ) (#20)
- `SceneManager` で「宇宙誌面パン＆ズーム」 cubicInOut tween (#21)
- `TitleScene` / `VersusScene` / `ResultScene` 実装、対戦は両プレイヤー同一お題 + お邪魔ブロック MVP

### 音
- `SoundManager` (WebAudio + HTMLAudioElement)、`MuteButton` 常駐 (#22)
- SFX 7 種 + BGM 4 種のフック整備、`localStorage` でミュート永続化
- アセット未投入でも 404 graceful

### 周辺
- `name-name` の PROJECTS に登録 (#23)
- Phaser 版コード一式は #11 で削除済 (#24 close)

### 統計
- 159 tests passing
- 9 PR (#11, #13–#22 の連続実装) + #29, #31, name-name#232

---

## Phase 3.5: 復元経路・テスト拡充・リファクタ (2026-06)

- `GameState` の任意局面復元 (URL クエリ / セーブデータ) 経路を追加 (#56 / #58)
- VersusScene 勝敗判定・PlayerBoard お邪魔・ChainRunner.delay 順序のテスト追加 (#54, #55)
- `PlayerBoard` から演出システム `BoardEffects` を切り出し (#57)
- 引き分け (`onDraw`) を撤去し勝敗を先着確定に統一 (#60)

## Phase 3.6: Next 2 つ表示・上空スポーン・着水スプラッシュ (2026-12)

- Next を 2 つ先まで保持・表示するようにした (#68)
  - `GameState.nextBlock` (単一) を `nextBlocks` キュー (常に 2 個) に拡張し、盤面右横に「次」(40px) /「その次」(32px) を縦に並べる `NextPanel` を追加
  - スポーン処理を `src/game/spawn.ts` の `spawnNextBlock` に一本化 (PlayerBoard / GameScene / main.ts の重複を排除)
- スポーン位置をビーカー上空 (盤面の 1 セル上) に変更し、着水演出のタイミングを移した (#68)
  - 水中物理の上端クランプもスポーン行にあわせて移行し、水面は通過するようになった
  - スポーン時点のスプラッシュを廃止し、ブロック中心が水面を跨いだ瞬間に波紋 (0.7) + 泡 3 個を発火するようにした
- セーブ形式を変更し `GAME_STATE_FORMAT_VERSION` を 1 → 2 に上げた (#68)
  - `nextBlocks` キュー化に伴う破壊的変更。v1 形式のセーブデータ / `?state=` URL は破棄される (deserialize で null になり、通常のお題ロードに進む)
- 次ブロック出現時に描画が前ブロックの着地位置から跳ね戻るポップバックを修正 (#68)
  - 落下ブロックの描画補間状態が追随対象のブロックを保持し、ブロックが変われば補間を作り直す

## Phase 3.7: 落下メカニクス刷新・水面 gameover (2026-12)

- 落下に空中フェーズを追加した (#71)
  - スポーンしたブロックは水面より上の空中に 2000ms (`AIR_PHASE_MS`) 留まり、その間は左右移動で列を選び直せる。時間経過で自動落下し、↓ を押すと即時落下する (新規操作は追加せず、既存の高速落下が兼ねる)
  - 空中フェーズのタイマーは GameState に持たせず、復元時は fallingBlock の row (`<= SPAWN_ROW` なら空中) から導出するため、セーブ形式は不変
- gameover 判定をスポーン不能から水面ルールに置き換えた (#71)
  - 満杯列への着地は盤面への上書きではなく、水面より上に乗る「はみ出しブロック」になった (#70 の上書き着地もこれで解消)
  - はみ出しブロックは自列の縦セグメントで連鎖判定に参加し、連鎖で下が消えれば盤面内へ沈み込む。連鎖確定後も残っていれば gameover
  - スポーンは空中へ常に行われるようになり、`isSpawnBlocked` / `ignoreSpawnBlocked` を廃止した
  - セーブ形式は `overflowBlock` の任意項目追加のみ (バージョンは 2 のまま)

## Phase 2 (Phaser 版): 対戦モード (2025-11-17)

> Phaser 版時代の履歴。`git log main` でコード履歴を参照可能。

### 追加機能
- 横画面レイアウト（800×650px）
- 2つのフィールド左右配置
- P1用操作（WASD）/ P2用操作（Arrow keys）
- 攻撃システム（お邪魔ブロック送信）
- 連鎖攻撃（連鎖数に応じた攻撃量増加）
- 勝敗判定（先に埋まった方が負け）

### 技術的変更
- GameBoardクラス抽出（ロジック共有化）
- VersusScene追加
- TitleSceneにモード選択追加

## Phase 1 (Phaser 版): シングルプレイ (2025-11-17)

### 基本システム
- テトリスからスリーセブンへの基本変換
- 5列×10行のフィールド
- 1-7の数字ブロック
- 合計7で消去するロジック
- 7の特別ルール（3つ必要）

### 追加機能
- 連鎖システム（連鎖ボーナス付き）
- ネクストブロック表示
- リスタート機能（Rキー）
- ハイスコア記録・表示（localStorage）
- 一時停止機能（Pキー）
- レベルシステム（難易度自動調整）
- タイトル画面（モード選択対応）
- 数字の出現確率調整（7を少なめに）

### バグ修正
- メモリリーク修正（Textオブジェクトプール実装）

## 解決済みの問題 (Phaser 版)

| Issue | 問題 | 解決策 |
|-------|------|--------|
| #1 | Textオブジェクト無限生成 | オブジェクトプール |
| #2 | 連鎖未実装 | 再帰チェック+遅延 |
| #3 | ネクスト表示なし | nextBlock変数追加 |
| #4 | リスタート不可 | scene.restart() |
| #5 | スコア保存なし | localStorage使用 |

## Phase 3 以降の予定 (未着手)

- 実音アセット制作 (kako 声 / シンセ録音)
- お題追加 (現状 3 件のみ)
- 対戦のお邪魔ブロックバランス調整
- 対戦の P2 入力 (CPU AI または ネット対戦)
- ShaderFilter による水の屈折表現
- 連鎖カウント・スコアの HUD 表示
