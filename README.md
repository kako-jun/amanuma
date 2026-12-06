# amanuma

ビーカーに溜めた水の中に落ちてくるブロックを使って遊ぶ、PixiJS v8 + Vite + TypeScript 製の水中落ち物パズル。

Live: <https://amanuma.pages.dev/> (Cloudflare Pages)

## 特徴

- **水中の物理**: 浮力・粘性減衰でブロックが「ふわっと」沈む semi-implicit Euler
- **ホワッと泡になる消去**: 合計 7 で消えたブロックが半透明の気泡数個になり、水面に向けてゆっくり上昇
- **着水の演出**: 着水時にセル横揺れ + 水面波紋 + 泡。Next 投入時も水面で「たぷん」
- **ビーカー形状 + 斜光ライティング**: 口広・底細の台形シルエットに、左上からの光源を反映 (ブロック上面ハイライト、下面影、ガラスの反射ライン、水面の光の筋)
- **シーン管理**: タイトル → シングル/対戦 → リザルトの画面切り替えは即時 (スライド等の遷移アニメーションなし)
- **タッチ + キーボード**: バーチャルパッドなしの画面分割タップ + 下スワイプ、キーボード ←→↓PRM、対戦は両プレイヤー同一お題

## 操作

| キー | 動作 |
|---|---|
| ← / → | 左右移動 |
| ↓ | 高速落下 |
| P | 一時停止トグル |
| R | リスタート |
| M | ミュート切替 |
| 1 / 2 | タイトル画面でシングル / 対戦選択 |
| Enter / Space | 確定 (タイトル / Result) |
| Esc | キャンセル (タイトルへ戻る) |

タッチ:

| 操作 | 動作 |
|---|---|
| canvas 左半分タップ | 左移動 |
| canvas 右半分タップ | 右移動 |
| 下スワイプ (50px+) | 高速落下 |

## ルール

- 5 列 × 10 行のビーカー
- 縦または横に連続したブロックの合計が **7** になると消える (例: 2+5, 3+4, 1+2+4)
- **7 のブロックは 3 つ以上連続** しないと消えない
- 消去後、上のブロックが落下 → 再判定で連鎖
- お題は初期盤面として残る (1・2 主体 + ターゲット 7 が積み上がった状態からスタート)
- シングルは **スコア制**: 合計 7 の消去は得点のみ (消去数 × 10 + そのステップの連鎖段数 × 50 をステップごとに加算)。ターゲット 7 をすべて消してもゲームは終わらず、スコアは画面右上に表示される
- 終了は **水面ルール** のみ: ブロックが水面より上にはみ出したまま連鎖解決後も残ればゲームオーバー
- 対戦モードは両者同一お題、各ステップの消去 N 個で相手に `floor(N/3)` 個のお邪魔ブロックを送信し合い、先に相手をゲームオーバーさせた方が勝ち
- 対戦モードは現状 **P1 のみ操作可** (P2 はキー未割当)。P2 は自動落下で沈み続けるため、操作しないと最終的に P1 の不戦勝になる MVP 仕様 (CPU AI / ネット対戦は今後の課題)
- ルールの詳細は [docs/rules.md](docs/rules.md) を参照 (本節は要約)

## 開発

### 必要な環境
- Node.js 22 以上
- npm

### セットアップ
```bash
npm install
```

### コマンド
```bash
npm run dev          # 開発サーバ (http://localhost:3000)
npm run build        # tsc + vite build
npm run preview      # ビルド結果プレビュー
npm run lint         # ESLint
npm run format       # Prettier
npm test             # Vitest (159 tests)
```

## ドキュメント

| ファイル | 内容 |
|---|---|
| [docs/architecture.md](docs/architecture.md) | 技術設計 (PixiJS 構成、シーン、物理、エフェクト、ビーカー、音) |
| [docs/rules.md](docs/rules.md) | ゲームルール |
| [docs/changelog.md](docs/changelog.md) | 開発履歴 |
| [DESIGN.md](DESIGN.md) | UI デザインシステム (カラーパレット、Inter フォント、グラスボタン) |

## 表示サイズ

論理解像度は 800×650。canvas は CSS で拡大せず、`src/main.ts` の `renderer.resize()` と `stage.scale` で viewport に収まる実 canvas サイズへ合わせる。

## フッター (訪問カウンタ・バージョン)

最下部の左に訪問数 (`N views`)、右にビルド日 (`vYYYY-MM-DD`、日本時間・ビルド時に `vite.config.ts` の `define` で自動注入) を小さく重ねる (`pointer-events: none` で canvas/タッチ操作を妨げない)。カウンタは Nostalgic (ID `amanuma-f717b47e`、URL `https://amanuma.llll-ll.com`) で、**本番ホスト名 `amanuma.llll-ll.com` でだけ**読込ごとに加算・表示する (dev / localhost / pages.dev では数えない)。取得失敗・非数字は非表示。ID・ホスト名の設定は `src/lib/visit-counter.ts` の `VISIT_COUNTER_CONFIG` のみ。

## サウンドアセット

`public/sounds/` 配下に以下のファイルを置くと自動で鳴ります (詳細は [public/sounds/README.md](public/sounds/README.md)):

- SFX: block-land / block-spawn / block-clear / chain-up / puzzle-cleared / game-over / ui-select
- BGM: bgm-title / bgm-game / bgm-versus / bgm-result

未投入でも 404 警告のみで全機能動作します。

## ライセンス

MIT

## 作者

kako-jun
