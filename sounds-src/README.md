# 着水音（ぽちゃん）の素材と出所

ゲームで鳴らす `public/sounds/block-splash-{1,2,3}.ogg` の元になった、ロスレスのマスター（FLAC）です。Issue #165。

## 中身

| マスター | ゲーム用 ogg | 生成の元（候補の名前） | 加工 |
| --- | --- | --- | --- |
| `water-drop-1.flac` | `block-splash-1.ogg` | `water-drop-pochan-d06-v4` | なし |
| `water-drop-2.flac` | `block-splash-2.ogg` | `water-drop-pochan-d06b-v5` | 終端に 40ms のフェードアウト |
| `water-drop-3.flac` | `block-splash-3.ogg` | `water-drop-pochan-d06b-v7` | 終端に 40ms のフェードアウト |

- ゲーム用 ogg だけに、さらに次の加工をしています（マスターは変えていません）。
  - **先頭 3 ms のフェードイン（3 本とも）**: AudioGen の生成物は先頭から鳴り始め、先頭が約 -20 dBFS から立ち上がるため、再生開始のクリック（ぷち音）を防ぐためです。
  - **1 本目（v4）は終端 10 ms のフェードアウト**: マスターは終端を加工していないので、ogg 側でクリックを防いでいます。
- マスターは **フェードアウトだけ**を適用し、音量は生成されたままです（16 kHz・モノラル・0.6 秒）。
- ゲーム用 ogg は、マスターを **ピークが約 -2 dBFS になるように音量を揃え（44.1 kHz へのリサンプル後の実測ピークは -2.0〜-1.5 dBFS）**、44.1 kHz・モノラル・Vorbis -q:a 6（モノラル公称 ≈110 kbps）に変換したものです（Issue #306 で mp3 から切替）。元のピークは 0.61 / 0.06 / 0.11 と大きく違い、そのままでは出し分けで音量がばらつくためです。元データ側は正規化していません。
- 3 本目（v7）は 0.54 秒付近にピークがあり、終端 40 ms のフェードで切れます。短い余韻が残らない素材です。
- 出し分けは、再生のたびに 3 本からランダムに 1 本を選び、微小なピッチ揺らぎを付けます（`src/audio/SoundManager.ts`）。

## 作り方

- スタジオ縦波（studio-tatenami）の流儀: AI で生成 → 候補 → 聴いて選定（kako-jun）→ マスター。
- 生成: Meta AudioCraft の AudioGen（`facebook/audiogen-medium`）を CPU で実行。生成は 0.6 秒で行い、あとから切り詰めていません（短くするには生成の長さを変える）。
- プロンプトは質感を表す単語だけの肯定形（音程の形容詞は使わない）。末尾に固定サフィックス `no music, no voice, sound effect only`。採用した 3 本の元の指定:
  - v4: `a tiny drop of water landing once on a calm pond surface, soft watery plip, no music, no voice, sound effect only`
  - v5・v7: 同じプロンプト（同じ設定で複数回生成した別の結果）
- 選定: 2026-12-14、kako-jun が約 20 本の候補（長さ 2 秒・0.6 秒など）から聴いて選びました。条件は「ぽちゃんのあとに音が続かない、1 回限り」。

## ライセンスの注意

生成に使った AudioGen のモデルは **CC-BY-NC 4.0（非商用）** です。生成物の扱い（公開・収益化の可否）は、このゲームの方針と合わせて kako-jun が判断してください。現時点では、公開リポジトリに置いて試遊に使う前提です。
