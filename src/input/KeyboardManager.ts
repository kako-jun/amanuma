/**
 * キーボード入力マネージャ (Issue #20)。
 *
 * - キーコードをゲームコマンドに変換し、登録されたハンドラへ通知する。
 * - ゲーム状態 (`status` / `isChaining`) は参照しない。入力封じは呼び出し側で行う。
 * - `attach()` でイベントを登録し、`detach()` で解除する。
 *
 * マッピング:
 *   ArrowLeft  → 'left'
 *   ArrowRight → 'right'
 *   ArrowDown  → 'drop'           (押すたびに 1 回通知、長押しの連続落下は呼び出し側が解釈)
 *   ArrowUp    → 'hardDrop'       (Issue #84: ハードドロップ。既存マッピングと衝突なし)
 *   z / Z      → 'rotateLeft'     (Issue #110: ピースの左回転。既存マッピングと衝突なし)
 *   x / X      → 'rotateRight'    (Issue #110: ピースの右回転。同上)
 *   p / P      → 'togglePause'
 *   r / R      → 'restart'
 *   1          → 'select1'        (Issue #21: タイトル画面で「シングル」)
 *   2          → 'select2'        (Issue #21: タイトル画面で「バトル」)
 *   3          → 'select3'        (Issue #85: タイトル画面で「設定」、Issue #187 で「問題」へ付け替え)
 *   4          → 'select4'        (Issue #187: タイトル画面で「設定」。タイトル以外では
 *                                  従来の空間マッピングの左として各シーンが解釈する)
 *   c / C      → 'selectContinue' (Issue #133: タイトル画面で「つづきから」。数字キーは
 *                                  1〜4 が選択用、6 以降は空間マッピング (左/右等) に割当済みのため、
 *                                  Continue の頭文字 c を使う。タイトル以外では無視される)
 *   7          → 'left'           (Issue #84: テンキー配置の空間マッピングを数字キーにも適用。
 *                                  4 は Issue #187 で select4 へ付け替えたため、左として
 *                                  使うシーンは select4 を left と同じに解釈する)
 *   6 / 9      → 'right'           2 は select2 と衝突するため割り当てない。5 は中央 = 無アクション)
 *   8          → 'hardDrop'
 *   テンキー (e.code = Numpad1..9) → タップの 4 方向マッピングを空間的に写した配置 (Issue #84):
 *     Numpad4 / Numpad1 / Numpad7 → 'left'   (斜めは横成分が勝つ)
 *     Numpad6 / Numpad3 / Numpad9 → 'right'
 *     Numpad2 → 'drop' / Numpad8 → 'hardDrop' / Numpad5 → 無アクション (中央)
 *   Escape     → 'cancel'         (Issue #21: タイトル/リザルトで「キャンセル / タイトルへ」)
 *   Enter / 空白 → 'confirm'       (Issue #21: リザルト等での「もう一度」)
 *   m / M      → 'mute'           (Issue #22: ミュート切替)
 *
 * バトル専用マッピング (Issue #49: 1 つのキーボードで 2 人プレイ。
 * 共有ストリームとは別のバトルチャンネル `onBattleCommand` へ通知する。
 * バトルハンドラが登録されているときだけ発火し、未登録時は対象キーも
 * 無反応 (preventDefault もしない) ため、シングル等の挙動は変わらない):
 *   P1: a / A → 'left'、d / D → 'right'、s / S → 'drop'、
 *       w / W → 'hardDrop'、q / Q → 'rotateLeft'、e / E → 'rotateRight'
 *   P2: ArrowLeft → 'left'、ArrowRight → 'right'、ArrowDown → 'drop'、
 *       ArrowUp → 'hardDrop'、',' / '<' → 'rotateLeft'、'.' / '>' → 'rotateRight'
 *       ('<' / '>' は Shift+',' / Shift+'.' で、Shift 併用も同一扱い)
 *   (大文字 (Shift) は小文字と同じ扱い。テンキーはバトル対象外 —
 *   テンキーが無いキーボードもあるため使わず、両者のキー配置も左右に
 *   離して 2 人の手がぶつからないようにしている (Issue #49 確定理由))
 *
 * 長押し対応: keydown のイベントは OS のオートリピートで連発される。
 * 左右移動などは「押している間に連続発火」が従来仕様だが、'drop' /
 * 'hardDrop' のリピートは通知しない (Issue #129: 1 回の押下 = 対象
 * ブロックへの 1 回の操作であり、リピートがブロック交代を跨ぐと次
 * ブロックが意図せず高速落下 / 即着地してしまう。drop の高速落下は
 * 呼び出し側のラッチが着地まで持続させるため、現在のブロックにも
 * リピートは不要)。明示的な keyup との対管理は実装しない。
 */

export type KeyboardCommand =
  | 'left'
  | 'right'
  | 'drop'
  | 'hardDrop'
  | 'rotateLeft'
  | 'rotateRight'
  | 'togglePause'
  | 'restart'
  | 'select1'
  | 'select2'
  | 'select3'
  | 'select4'
  | 'selectContinue'
  | 'cancel'
  | 'confirm'
  | 'mute'

/** バトルで盤面へ送る操作コマンド (Issue #49)。 */
export type BattleBoardCommand =
  | 'left'
  | 'right'
  | 'drop'
  | 'hardDrop'
  | 'rotateLeft'
  | 'rotateRight'

/**
 * バトル専用チャンネルのイベント (Issue #49)。
 * `player` が操作対象のプレイヤー、`command` がその盤面への操作。
 */
export type BattleKeyboardCommand = {
  player: 1 | 2
  command: BattleBoardCommand
}

/** Window / HTMLElement のどちらでも attach できるよう緩く受ける。 */
type KeyboardTarget = Window | HTMLElement

export class KeyboardManager {
  private readonly handlers: Set<(cmd: KeyboardCommand) => void> = new Set()
  private readonly battleHandlers: Set<(cmd: BattleKeyboardCommand) => void> =
    new Set()
  private attachedTarget: KeyboardTarget | null = null

  /**
   * keydown ハンドラ。
   *
   * - キーがコマンドに対応していない場合は何もせず、preventDefault も呼ばない
   *   (= 既存のフォーカス移動などを邪魔しない)。
   * - 対応キーは preventDefault してスクロール等を抑制する。
   */
  private readonly onKeyDown = (event: Event): void => {
    // attach 先によって event の具象型が KeyboardEvent ではない可能性があるため
    // 最小限のダックタイピングで判定する。
    const e = event as KeyboardEvent
    // DOM フォーム (問題パネル等、Issue #187) に入力中はゲームキーとして
    // 扱わない: フィールド自身のキー動作 (文字入力・貼り付け) を優先し、
    // preventDefault で入力を潰したりゲームコマンドへ化けさせたりしない。
    const target = e.target as
      | { tagName?: string; isContentEditable?: boolean }
      | null
      | undefined
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable === true)
    ) {
      return
    }
    // テンキーの数字は e.key では数字キーと区別できないため、先に e.code で
    // 判定する (Issue #84)。テンキー以外では undefined が返り、通常の
    // e.key 判定へフォールスルーする。
    const numpadCmd = this.mapNumpadCodeToCommand(e.code)
    if (numpadCmd !== undefined) {
      // Numpad5 (中央) は無アクション: 未対応キーと同じ扱いで
      // preventDefault もしない。
      if (numpadCmd === null) return
      this.dispatchKeyCommand(e, numpadCmd)
      return
    }
    // バトル専用マッピング (Issue #49): バトルハンドラが登録されて
    // いるときだけ解決・通知し、共有ストリームへは流さない (矢印キーが
    // P2 と共有側の両方へ二重に届くのを防ぐ)。未登録時は対象キーでも
    // 何もせず preventDefault もしないため、バトル以外では従来通り
    // WASD / QE / ',' / '.' は無反応で、矢印キーは共有側へ進む。
    const battleCmd = this.mapKeyToBattleCommand(e.key)
    if (battleCmd !== null && this.battleHandlers.size > 0) {
      this.dispatchBattleKeyCommand(e, battleCmd)
      return
    }
    const cmd = this.mapKeyToCommand(e.key)
    if (cmd === null) return
    this.dispatchKeyCommand(e, cmd)
  }

  /**
   * 解決済みコマンドの通知 (preventDefault 込み)。
   *
   * Issue #129: OS オートリピート (e.repeat) は新しい押下ではないため、
   * 'drop' / 'hardDrop' に限り通知しない。これらは「1 回の押下 = 対象
   * ブロックへの 1 回の操作」が意味論であり (drop は着地まで持続する
   * ラッチ + ブーストで、現在のブロックにはリピート不要。hardDrop は
   * 即時着地)、リピートを素通しすると、前ブロック宛てに押し続けた
   * キーの残りがスポーン直後の次ブロックへ効いてしまう (スポーン直後の
   * 初速が速くなる / 次ブロックが即着地する)。preventDefault は維持し、
   * 押し続けでページがスクロールしない従来挙動は変えない。
   * 左右移動など他のコマンドは、長押し = リピートでの連続発火が
   * 従来仕様のため対象外。
   */
  private dispatchKeyCommand(e: KeyboardEvent, cmd: KeyboardCommand): void {
    e.preventDefault()
    if (e.repeat && (cmd === 'drop' || cmd === 'hardDrop')) return
    this.dispatch(cmd)
  }

  /**
   * バトルコマンドの通知 (preventDefault 込み、Issue #49)。
   * リピート抑制は共有側と同じ Issue #129 の規則を適用する:
   * 'drop' / 'hardDrop' のオートリピートは通知せず、左右移動の
   * リピートは素通しする。
   */
  private dispatchBattleKeyCommand(
    e: KeyboardEvent,
    cmd: BattleKeyboardCommand
  ): void {
    e.preventDefault()
    if (e.repeat && (cmd.command === 'drop' || cmd.command === 'hardDrop')) {
      return
    }
    for (const h of [...this.battleHandlers]) {
      h(cmd)
    }
  }

  /** 登録ハンドラ全員へコマンドを通知する (スナップショットで反復し、呼び出し中の subscribe/unsubscribe に安全)。 */
  private dispatch(cmd: KeyboardCommand): void {
    for (const h of [...this.handlers]) {
      h(cmd)
    }
  }

  /** イベントリスナを target に登録する。既に attach 済みなら一度 detach してから貼り直す。 */
  attach(target: KeyboardTarget = window): void {
    if (this.attachedTarget !== null) {
      this.detach()
    }
    target.addEventListener('keydown', this.onKeyDown)
    this.attachedTarget = target
  }

  /** イベントリスナを解除する。未 attach なら no-op。 */
  detach(): void {
    if (this.attachedTarget === null) return
    this.attachedTarget.removeEventListener('keydown', this.onKeyDown)
    this.attachedTarget = null
  }

  /**
   * コマンドハンドラを登録し、登録解除用の関数を返す。
   * 同じハンドラ参照を複数回 onCommand しても Set なので重複しない。
   */
  onCommand(handler: (cmd: KeyboardCommand) => void): () => void {
    this.handlers.add(handler)
    return () => {
      this.handlers.delete(handler)
    }
  }

  /** テスト用フック: 現在登録されているハンドラ数。 */
  get handlerCount(): number {
    return this.handlers.size
  }

  /**
   * バトル専用ハンドラを登録し、登録解除用の関数を返す (Issue #49)。
   * `onCommand` と同じく Set で管理するため、同じハンドラ参照の
   * 重複登録はしない。バトルハンドラが 1 つも登録されていない間、
   * バトル対象キーは発火しない。
   */
  onBattleCommand(handler: (cmd: BattleKeyboardCommand) => void): () => void {
    this.battleHandlers.add(handler)
    return () => {
      this.battleHandlers.delete(handler)
    }
  }

  /** テスト用フック: 現在登録されているバトルハンドラ数 (Issue #49)。 */
  get battleHandlerCount(): number {
    return this.battleHandlers.size
  }

  private mapKeyToCommand(key: string): KeyboardCommand | null {
    switch (key) {
      case 'ArrowLeft':
        return 'left'
      case 'ArrowRight':
        return 'right'
      case 'ArrowDown':
        return 'drop'
      case 'ArrowUp':
        return 'hardDrop'
      case 'z':
      case 'Z':
        return 'rotateLeft'
      case 'x':
      case 'X':
        return 'rotateRight'
      case 'p':
      case 'P':
        return 'togglePause'
      case 'r':
      case 'R':
        return 'restart'
      case '1':
        return 'select1'
      case '2':
        return 'select2'
      case '3':
        return 'select3'
      case '4':
        return 'select4'
      case 'c':
      case 'C':
        return 'selectContinue'
      // 数字キー側の空間マッピング (Issue #84)。2 は select2 と衝突するため
      // 割り当てず、5 は中央 = 無アクション (未対応のまま)。
      case '7':
        return 'left'
      case '6':
      case '9':
        return 'right'
      case '8':
        return 'hardDrop'
      case 'Escape':
        return 'cancel'
      case 'Enter':
      case ' ':
        return 'confirm'
      case 'm':
      case 'M':
        return 'mute'
      default:
        return null
    }
  }

  /**
   * バトル専用マッピング (Issue #49): 物理キーからプレイヤー付きの
   * バトルコマンドへ変換する。P1 は WASD + QE、P2 は矢印キー + ',' / '.'。
   * 大文字 (Shift) は小文字と同じ扱い。P2 の回転キーも Shift 併用も同一扱い
   * (Shift+',' の '<' → 'rotateLeft'、Shift+'.' の '>' → 'rotateRight')。
   * 対応しないキーは null。
   * テンキーは e.code 側の従来マッピングが優先され、ここには含めない。
   */
  private mapKeyToBattleCommand(key: string): BattleKeyboardCommand | null {
    switch (key) {
      case 'a':
      case 'A':
        return { player: 1, command: 'left' }
      case 'd':
      case 'D':
        return { player: 1, command: 'right' }
      case 's':
      case 'S':
        return { player: 1, command: 'drop' }
      case 'w':
      case 'W':
        return { player: 1, command: 'hardDrop' }
      case 'q':
      case 'Q':
        return { player: 1, command: 'rotateLeft' }
      case 'e':
      case 'E':
        return { player: 1, command: 'rotateRight' }
      case 'ArrowLeft':
        return { player: 2, command: 'left' }
      case 'ArrowRight':
        return { player: 2, command: 'right' }
      case 'ArrowDown':
        return { player: 2, command: 'drop' }
      case 'ArrowUp':
        return { player: 2, command: 'hardDrop' }
      case ',':
      case '<':
        return { player: 2, command: 'rotateLeft' }
      case '.':
      case '>':
        return { player: 2, command: 'rotateRight' }
      default:
        return null
    }
  }

  /**
   * テンキー (e.code = 'Numpad1'..'Numpad9') の空間マッピング (Issue #84)。
   *
   * タップの 4 方向マッピングをテンキー配置へ写したもの: 4 = 左、6 = 右、
   * 2 = ソフトドロップ、8 = ハードドロップ。斜めはタップの斜め規則と一致
   * させ、横成分が勝つ (1 / 7 = 左、3 / 9 = 右)。
   *
   * 戻り値: テンキー数字でなければ undefined (呼び出し側は e.key 判定へ
   * フォールスルー)、Numpad5 (中央 = 無アクション) は null、それ以外は
   * 対応コマンド。
   */
  private mapNumpadCodeToCommand(
    code: string
  ): KeyboardCommand | null | undefined {
    switch (code) {
      case 'Numpad4':
      case 'Numpad1':
      case 'Numpad7':
        return 'left'
      case 'Numpad6':
      case 'Numpad3':
      case 'Numpad9':
        return 'right'
      case 'Numpad2':
        return 'drop'
      case 'Numpad8':
        return 'hardDrop'
      case 'Numpad5':
        return null
      default:
        return undefined
    }
  }
}
