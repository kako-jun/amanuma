# Sound assets

amanuma の SFX / BGM 配置先 (Issue #22)。

`SoundManager` は `/sounds/{key}.ogg` を参照する。
ここに以下のファイル名で **ogg** (Vorbis) を置けば、リビルド不要で自動的に再生される。

ファイルが無くても `SoundManager` は黙って silent (404 警告のみ) になる設計なので、
**実音は揃え次第ここにコミットする**。

例外 1: `block-land` と `block-clear` は **WebAudio 合成**
(`src/audio/sfxSynth.ts`) で鳴らすため、ogg は不要で、置いても合成が
優先される (Issue #106 / #131)。着地音は硬いガラスの「カラカラ」、消去音は
ヒビの「パリッ」。合成音は再生ごとに複数バリアントからのランダム選択 +
微妙なピッチ変化が付く (Issue #131)。ファイル再生に戻す場合は合成対象から
外すこと。

例外 2: ファイル SFX のバリアント出し分け + ピッチ揺らぎは **全ファイル
SFX キー共通の仕組み** (Issue #302、元は `block-splash` 専用だったものを
一般化)。本数テーブル `SFX_VARIANT_COUNTS`
(`src/audio/SoundManager.ts` の export 定数) に N ≥ 2 が登録されたキーは、
再生ごとに `{key}-{1..N}.ogg` からランダムに 1 本選び、`playbackRate` で
±4% (`PITCH_JITTER`) のピッチ揺らぎを付けて鳴らす。現在登録があるのは
`block-splash` (着水の「ぽちゃん」、**実音サンプル 3 本**:
`block-splash-1.ogg` / `-2.ogg` / `-3.ogg`、Issue #165) のみ。他キーで
バリアントを使うには、番号付きファイルを置くことに加えて、このテーブルへの
本数登録 (コード変更) が要る。未登録のキーは従来通り `{key}.ogg` の単一
ファイルをそのまま再生する (単一ファイル契約は不変) ため、登録済みの
`block-splash` では `block-splash.ogg` という名前のファイルは使わない。
失敗時の扱いはキーで異なる: ファイルが無い場合は原則無音 (404 黙殺) で、
読み込み (404・デコード失敗) や再生 (autoplay 拒否など) に失敗したら
WebAudio 合成 (`playSplash`) にフォールバックするのは `block-splash` のみ
(他キーはフォールバックなし)。BGM は対象外 (バリアント・揺らぎなし)。
`block-splash` の素材は AudioGen 生成音で、
出所・プロンプト・加工・ライセンスの注意 (モデルは CC-BY-NC 4.0) と
ロスレスのマスター (FLAC) は `sounds-src/README.md` と `sounds-src/` を参照。
オフライン時: `public/sw.js` は network-first のランタイムキャッシュなので、
`block-splash` については、Issue #313 以降は `unlock()` 時のプリロード
(fetch) で全バリアントがキャッシュに入るため、オンラインで一度 unlock
した後は全バリアントがオフラインでも鳴る。プリロードできていない
バリアントは `block-splash` の合成音にフォールバックする
(既存の BGM・SFX と同じ挙動)。

再生経路 (Issue #313): `unlock()` でプリロード (事前デコード) されるのは
`block-splash` の全バリアントのみ。他のファイル SFX はプリロードされず、
初回再生時にロードを開始する (その回の再生は HTMLAudio 経路で、次回から
WebAudio 経路に乗る)。`SampleBank` (`src/audio/sampleBank.ts`) が
fetch + `decodeAudioData` で事前デコードし、再生は WebAudio の
`AudioBufferSourceNode` で即時発音する (HTMLAudio の取得・デコード待ちに
よる発音ラグの解消)。バッファ未準備の回の再生と、WebAudio
デコードが使えない環境では従来通り `new Audio(src)` の HTMLAudio 経路で
鳴らす。ピッチ揺らぎはどちらの経路でも `playbackRate` = ピッチ係数
(ピッチと速度が連動)。BGM は対象外で従来通り HTMLAudio。

## 期待されるファイル名

### SFX (短い効果音)

| ファイル名           | 用途                                              |
| -------------------- | ------------------------------------------------- |
| `block-land.ogg`     | ブロック着水。`PlayerBoard.emitLandEffect` で発火 (**合成音に移行済み、不要**) |
| `block-spawn.ogg`    | 新ブロックがスポーン (= 水面に投入される) 瞬間    |
| `block-splash-{1,2,3}.ogg` | ブロックの着水 (水面通過) 瞬間。3 本からランダム選択 + ピッチ揺らぎ (Issue #165)。失敗時は合成にフォールバック |
| `block-clear.ogg`    | 連鎖 1 段ぶんの消去音 (**合成音に移行済み、不要**) |
| `chain-up.ogg`       | 2 連鎖目以降に重ねる「盛り上げ」音                |
| `puzzle-cleared.ogg` | クリア (残 7 が 0) / 対戦勝利時                   |
| `game-over.ogg`      | ゲームオーバー / 対戦敗北時                       |
| `ui-select.ogg`      | タイトル・リザルトでのボタン選択音                |

バリアント命名: 上表のどの SFX キーでも、`{key}-{番号}.ogg` 形式
(例: `chain-up-1.ogg` / `chain-up-2.ogg`) のバリアントが使える。ただし
鳴らすには番号付きファイルを置くだけでは足りず、`src/audio/SoundManager.ts`
の `SFX_VARIANT_COUNTS` にそのキーの本数 (N ≥ 2) を登録する必要がある
(例外 2 参照)。現在登録済みは `block-splash` の 3 本のみで、未登録のキーは
`{key}.ogg` の単一ファイルとして鳴る。なお `block-land` / `block-clear` は
合成優先 (例外 1) で、ファイルバリアントが鳴るのは AudioContext が
使えない場合だけである。

### BGM (ループ再生)

| ファイル名       | シーン | loop         |
| ---------------- | ------ | ------------ |
| `bgm-title.ogg`  | Title  | ✓            |
| `bgm-game.ogg`   | Single | ✓            |
| `bgm-battle.ogg` | Battle | ✓            |
| `bgm-result.ogg` | Result | ✗ (1 度きり) |

BGM の volume は既定 0.4 (SFX 0.7)。`SoundManagerOptions` で調整可。

## 推奨スペック

- フォーマット: **ogg / Vorbis -q:a 6** (モノラル公称 ≈110 kbps)
- サンプリング: 44.1 kHz
- 長さ:
  - SFX は 0.5 〜 2 秒以内、フェードイン/アウト不要
  - BGM は 30 秒 〜 2 分でループ点を綺麗に
- ピーク: -2 dBFS 程度 (ogg 化で歪まないマージン)

## 制作メモ (将来の自分へ)

- `block-land` と `block-spawn` は **似た系統で違う高さ** にする
  (連続して鳴っても疲れない)
- `chain-up` は単音ではなく「コードが 1 段上がる」イメージで
  (連鎖 2,3,4... と上がっていく時に重ねるだけで盛り上がる)
- `puzzle-cleared` と `game-over` は明確に対比 (上行 vs 下行)
- BGM はすべて水中残響系。`bgm-battle` だけはテンポを少し上げる

## アセット未配置時の挙動

`new Audio(src)` が `error` イベントを発火するだけで、JS は落ちない。
ブラウザコンソールに 404 警告が並ぶが、ゲーム進行には影響しない。
