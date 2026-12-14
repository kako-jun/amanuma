/**
 * KeyboardManager のユニットテスト (Issue #20)。
 *
 * jsdom 環境で KeyboardEvent を発火させ、コマンド変換とハンドラ通知を検証する。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  KeyboardManager,
  type BattleKeyboardCommand,
  type KeyboardCommand,
} from './KeyboardManager'

describe('KeyboardManager', () => {
  let manager: KeyboardManager
  let received: KeyboardCommand[]

  beforeEach(() => {
    manager = new KeyboardManager()
    received = []
    manager.onCommand(cmd => received.push(cmd))
    manager.attach(window)
  })

  afterEach(() => {
    manager.detach()
  })

  function fire(key: string): KeyboardEvent {
    const ev = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(ev)
    return ev
  }

  it('ArrowLeft → left', () => {
    fire('ArrowLeft')
    expect(received).toEqual(['left'])
  })

  it('ArrowRight → right', () => {
    fire('ArrowRight')
    expect(received).toEqual(['right'])
  })

  it('ArrowDown → drop', () => {
    fire('ArrowDown')
    expect(received).toEqual(['drop'])
  })

  it('p / P → togglePause', () => {
    fire('p')
    fire('P')
    expect(received).toEqual(['togglePause', 'togglePause'])
  })

  it('r / R → restart', () => {
    fire('r')
    fire('R')
    expect(received).toEqual(['restart', 'restart'])
  })

  it('未対応キーは通知されない', () => {
    fire('a')
    fire('q')
    fire('F1')
    expect(received).toEqual([])
  })

  it('z → rotateLeft / x → rotateRight (Issue #110)', () => {
    fire('z')
    expect(received).toEqual(['rotateLeft'])
    fire('x')
    expect(received).toEqual(['rotateLeft', 'rotateRight'])
    fire('Z')
    fire('X')
    expect(received).toEqual([
      'rotateLeft',
      'rotateRight',
      'rotateLeft',
      'rotateRight',
    ])
  })

  it('1 → select1', () => {
    fire('1')
    expect(received).toEqual(['select1'])
  })

  it('2 → select2', () => {
    fire('2')
    expect(received).toEqual(['select2'])
  })

  it('3 → select3 (Issue #85)', () => {
    fire('3')
    expect(received).toEqual(['select3'])
  })

  it('c / C → selectContinue (Issue #133)', () => {
    fire('c')
    fire('C')
    expect(received).toEqual(['selectContinue', 'selectContinue'])
  })

  it('TC-K-02: 3 のオートリピート (keydown 連発) では連発分だけ select3 が通知される', () => {
    fire('3')
    fire('3')
    fire('3')
    expect(received).toEqual(['select3', 'select3', 'select3'])
  })

  it('TC-K-03: Shift+3 (key="#") と全角『３』は select3 にならない (現行仕様の固定)', () => {
    fire('#')
    fire('３')
    expect(received).toEqual([])
  })

  it('Escape → cancel', () => {
    fire('Escape')
    expect(received).toEqual(['cancel'])
  })

  it('Enter / 空白 → confirm', () => {
    fire('Enter')
    fire(' ')
    expect(received).toEqual(['confirm', 'confirm'])
  })

  it('m / M → mute (Issue #22)', () => {
    fire('m')
    fire('M')
    expect(received).toEqual(['mute', 'mute'])
  })

  it('対応キーは preventDefault される', () => {
    const ev = fire('ArrowLeft')
    expect(ev.defaultPrevented).toBe(true)
  })

  it('未対応キーは preventDefault されない', () => {
    const ev = fire('a')
    expect(ev.defaultPrevented).toBe(false)
  })

  it('detach 後はハンドラに通知されない', () => {
    manager.detach()
    fire('ArrowLeft')
    expect(received).toEqual([])
  })

  it('onCommand の戻り値で unsubscribe できる', () => {
    const extra: KeyboardCommand[] = []
    const unsub = manager.onCommand(cmd => extra.push(cmd))
    fire('ArrowLeft')
    expect(extra).toEqual(['left'])
    unsub()
    fire('ArrowLeft')
    expect(extra).toEqual(['left']) // 増えない
    // ベースのハンドラは引き続き動く。
    expect(received).toEqual(['left', 'left'])
  })

  it('複数のハンドラ全部に通知される', () => {
    const a: KeyboardCommand[] = []
    const b: KeyboardCommand[] = []
    manager.onCommand(cmd => a.push(cmd))
    manager.onCommand(cmd => b.push(cmd))
    fire('ArrowRight')
    expect(a).toEqual(['right'])
    expect(b).toEqual(['right'])
  })

  it('attach を 2 回呼んでも重複登録されない', () => {
    // 既存 manager は beforeEach で attach 済み。もう一度 attach。
    manager.attach(window)
    fire('ArrowLeft')
    // 同じハンドラへ 1 回だけ通知される。
    expect(received).toEqual(['left'])
  })

  it('detach を未 attach のまま呼んでも例外にならない', () => {
    const m = new KeyboardManager()
    expect(() => m.detach()).not.toThrow()
  })

  it('handlerCount にハンドラ数が反映される', () => {
    const m = new KeyboardManager()
    expect(m.handlerCount).toBe(0)
    const unsub = m.onCommand(() => {})
    expect(m.handlerCount).toBe(1)
    m.onCommand(() => {})
    expect(m.handlerCount).toBe(2)
    unsub()
    expect(m.handlerCount).toBe(1)
  })

  it('vi spy で通知回数を確認できる', () => {
    const spy = vi.fn()
    const m = new KeyboardManager()
    m.onCommand(spy)
    m.attach(window)
    fire('ArrowDown')
    fire('ArrowDown')
    m.detach()
    expect(spy).toHaveBeenCalledTimes(2)
    expect(spy).toHaveBeenNthCalledWith(1, 'drop')
  })
})

/**
 * Issue #84 の追加マッピング: ArrowUp、テンキー (e.code) の空間マッピング、
 * 数字キーの空間マッピング。
 *
 * テンキーは e.key では数字キーと区別できないため e.code が優先される。
 * そのため各テンキーテストでは e.key に数字キーの文字 ('1' など) を入れ、
 * code 優先で空間マッピングに倒れることも同時に固定する。
 */
describe('KeyboardManager の Issue #84 追加マッピング', () => {
  let manager: KeyboardManager
  let received: KeyboardCommand[]

  beforeEach(() => {
    manager = new KeyboardManager()
    received = []
    manager.onCommand(cmd => received.push(cmd))
    manager.attach(window)
  })

  afterEach(() => {
    manager.detach()
  })

  function fireKey(key: string, code = ''): KeyboardEvent {
    const ev = new KeyboardEvent('keydown', {
      key,
      code,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(ev)
    return ev
  }

  it('KB-01: ArrowUp → hardDrop', () => {
    fireKey('ArrowUp')
    expect(received).toEqual(['hardDrop'])
  })

  it('KB-02: ArrowUp は preventDefault される', () => {
    const ev = fireKey('ArrowUp')
    expect(ev.defaultPrevented).toBe(true)
  })

  it('KB-N01: Numpad1 (key="1") → left (code 優先で select1 にならない)', () => {
    fireKey('1', 'Numpad1')
    expect(received).toEqual(['left'])
  })

  it('KB-N02: Numpad2 (key="2") → drop (code 優先で select2 にならない)', () => {
    fireKey('2', 'Numpad2')
    expect(received).toEqual(['drop'])
  })

  it('KB-N03: Numpad3 (key="3") → right (code 優先で select3 にならない)', () => {
    fireKey('3', 'Numpad3')
    expect(received).toEqual(['right'])
  })

  it('KB-N04: Numpad4 → left', () => {
    fireKey('4', 'Numpad4')
    expect(received).toEqual(['left'])
  })

  it('KB-N05: Numpad5 は通知なし・preventDefault なし (中央 = 無アクション)', () => {
    const ev = fireKey('5', 'Numpad5')
    expect(received).toEqual([])
    expect(ev.defaultPrevented).toBe(false)
  })

  it('KB-N06: Numpad6 → right', () => {
    fireKey('6', 'Numpad6')
    expect(received).toEqual(['right'])
  })

  it('KB-N07: Numpad7 → left', () => {
    fireKey('7', 'Numpad7')
    expect(received).toEqual(['left'])
  })

  it('KB-N08: Numpad8 → hardDrop', () => {
    fireKey('8', 'Numpad8')
    expect(received).toEqual(['hardDrop'])
  })

  it('KB-N09: Numpad9 → right', () => {
    fireKey('9', 'Numpad9')
    expect(received).toEqual(['right'])
  })

  it('KB-N10: NumpadEnter は従来通り confirm に落ちる', () => {
    fireKey('Enter', 'NumpadEnter')
    expect(received).toEqual(['confirm'])
  })

  it('KB-D01: 数字キー 4 → select4 (Issue #187 でタイトル選択キーへ付け替え。ゲーム中は各シーンが left として解釈する)', () => {
    fireKey('4')
    expect(received).toEqual(['select4'])
  })

  it('KB-D01b: フォーム入力 (input / textarea / select) へのキーはゲームコマンド化しない (Issue #187)', () => {
    const input = document.createElement('input')
    document.body.appendChild(input)
    input.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: '1',
        bubbles: true,
        cancelable: true,
      })
    )
    const textarea = document.createElement('textarea')
    document.body.appendChild(textarea)
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: '3',
        bubbles: true,
        cancelable: true,
      })
    )
    expect(received).toEqual([])
    input.remove()
    textarea.remove()
  })

  it('KB-D01c: select / contentEditable へのキーもゲームコマンド化せず、preventDefault で入力を潰さない (Issue #187)', () => {
    const select = document.createElement('select')
    document.body.appendChild(select)
    const evSelect = new KeyboardEvent('keydown', {
      key: '4',
      bubbles: true,
      cancelable: true,
    })
    select.dispatchEvent(evSelect)
    expect(received).toEqual([])
    expect(evSelect.defaultPrevented).toBe(false)

    const editable = document.createElement('div')
    Object.defineProperty(editable, 'isContentEditable', { value: true })
    document.body.appendChild(editable)
    const evEdit = new KeyboardEvent('keydown', {
      key: '1',
      bubbles: true,
      cancelable: true,
    })
    editable.dispatchEvent(evEdit)
    expect(received).toEqual([])
    expect(evEdit.defaultPrevented).toBe(false)

    select.remove()
    editable.remove()
  })

  it('KB-D02: 数字キー 7 → left', () => {
    fireKey('7')
    expect(received).toEqual(['left'])
  })

  it('KB-D03: 数字キー 6 → right', () => {
    fireKey('6')
    expect(received).toEqual(['right'])
  })

  it('KB-D04: 数字キー 9 → right', () => {
    fireKey('9')
    expect(received).toEqual(['right'])
  })

  it('KB-D05: 数字キー 8 → hardDrop', () => {
    fireKey('8')
    expect(received).toEqual(['hardDrop'])
  })

  it('KB-D06: 数字キー 5 は無アクション (通知なし・preventDefault なし)', () => {
    const ev = fireKey('5')
    expect(received).toEqual([])
    expect(ev.defaultPrevented).toBe(false)
  })
})

/**
 * Issue #129: ↓ / ↑ の OS オートリピート対策。
 *
 * 'drop' / 'hardDrop' は「1 回の押下 = 対象ブロックへの 1 回の操作」
 * (drop は着地まで持続するラッチ + ブースト、hardDrop は即時着地) であり、
 * キーを押し続けたときに OS が連発するリピート keydown (repeat: true) は
 * 新しい押下ではない。リピートをそのまま通知すると、前ブロック宛ての
 * 長押しの残りが、スポーン直後の次ブロックへ DROP_BOOST + ラッチ
 * (または即時ハードドロップ) として効いてしまい、「スポーン直後の
 * 初速が速い」バグになる。リピートは drop / hardDrop に限り通知しない。
 * 左右移動は長押し = リピートでの連続移動が従来仕様のため対象外。
 */
describe('KeyboardManager のオートリピート (Issue #129)', () => {
  let manager: KeyboardManager
  let received: KeyboardCommand[]

  beforeEach(() => {
    manager = new KeyboardManager()
    received = []
    manager.onCommand(cmd => received.push(cmd))
    manager.attach(window)
  })

  afterEach(() => {
    manager.detach()
  })

  function fireKey(key: string, code = '', repeat = false): KeyboardEvent {
    const ev = new KeyboardEvent('keydown', {
      key,
      code,
      repeat,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(ev)
    return ev
  }

  it('KM129-01: ArrowDown のリピートは drop を再通知しない (初回のみ、preventDefault は維持)', () => {
    fireKey('ArrowDown')
    const ev = fireKey('ArrowDown', '', true)
    fireKey('ArrowDown', '', true)
    expect(received).toEqual(['drop'])
    // 通知しなくてもスクロール抑制は維持する (押し続けで画面が動かない)。
    expect(ev.defaultPrevented).toBe(true)
  })

  it('KM129-02: ArrowUp のリピートは hardDrop を再通知しない', () => {
    fireKey('ArrowUp')
    fireKey('ArrowUp', '', true)
    fireKey('ArrowUp', '', true)
    expect(received).toEqual(['hardDrop'])
  })

  it('KM129-03: テンキー Numpad2 / Numpad8 のリピートも drop / hardDrop を再通知しない', () => {
    fireKey('2', 'Numpad2')
    fireKey('2', 'Numpad2', true)
    fireKey('8', 'Numpad8')
    fireKey('8', 'Numpad8', true)
    expect(received).toEqual(['drop', 'hardDrop'])
  })

  it('KM129-04: 数字キー 8 (hardDrop) のリピートも再通知しない', () => {
    fireKey('8')
    fireKey('8', '', true)
    expect(received).toEqual(['hardDrop'])
  })

  it('KM129-05: ArrowLeft / ArrowRight のリピートは従来通り通知される (長押し移動の維持)', () => {
    fireKey('ArrowLeft')
    fireKey('ArrowLeft', '', true)
    fireKey('ArrowRight', '', true)
    expect(received).toEqual(['left', 'left', 'right'])
  })

  it('KM129-06: リピートでない ArrowDown はその都度 drop を通知する (離して再押下)', () => {
    fireKey('ArrowDown')
    fireKey('ArrowDown')
    expect(received).toEqual(['drop', 'drop'])
  })

  it('KM129-07: タップ相当の押下は drop をちょうど 1 回通知し、間のリピートは挟まず、keyup 後の再押下で再び通知する', () => {
    // 1 回の押下 (keydown 本体 + OS リピート連発) では drop は 1 回だけ。
    fireKey('ArrowDown')
    fireKey('ArrowDown', '', true)
    fireKey('ArrowDown', '', true)
    expect(received).toEqual(['drop'])
    // キーを離し (KeyboardManager は keyup を購読しないため、離した事実は
    // 次の repeat: false の keydown としてだけ現れる)、改めて押すと
    // 新しい押下として再度通知される。
    window.dispatchEvent(
      new KeyboardEvent('keyup', { key: 'ArrowDown', bubbles: true })
    )
    fireKey('ArrowDown')
    expect(received).toEqual(['drop', 'drop'])
  })
})

/**
 * Issue #49: 1 つのキーボードで 2 人プレイするためのバトル専用チャンネル。
 *
 * P1 は WASD + QE、P2 は矢印キー + ',' / '.' を、共有ストリームとは別の
 * `onBattleCommand` へ `{player, command}` で通知する。契約:
 * - バトルハンドラ登録中はバトル対象キーはバトルチャンネルだけへ流れ、
 *   共有ストリームへは流れない (矢印キーの二重処理防止)。
 * - バトルハンドラ未登録時はバトル専用キー (WASD / QE / ',' / '.') は
 *   完全無反応 (通知なし・preventDefault なし) で、矢印キーは従来通り
 *   共有ストリームへ落ちる (シングル等の挙動はバイト同一)。
 * - Issue #129 のリピート抑制 (drop / hardDrop) はバトル側にも適用され、
 *   抑制されたリピートでも preventDefault は維持される。
 * - Issue #187 のフォーム入力ガードもバトルチャンネルに適用される。
 */
describe('KeyboardManager のバトルチャンネル (Issue #49)', () => {
  let manager: KeyboardManager
  let shared: KeyboardCommand[]
  let battle: BattleKeyboardCommand[]

  beforeEach(() => {
    manager = new KeyboardManager()
    shared = []
    battle = []
    manager.onCommand(cmd => shared.push(cmd))
    manager.attach(window)
  })

  afterEach(() => {
    manager.detach()
  })

  function registerBattle(): () => void {
    return manager.onBattleCommand(cmd => battle.push(cmd))
  }

  function fire(
    key: string,
    opts: { code?: string; repeat?: boolean } = {}
  ): KeyboardEvent {
    const ev = new KeyboardEvent('keydown', {
      key,
      code: opts.code ?? '',
      repeat: opts.repeat ?? false,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(ev)
    return ev
  }

  it('KB49-KM-01: P1 キー (a d s w q e) はバトルチャンネルへ player=1 で流れ、共有へは流れない', () => {
    registerBattle()
    for (const key of ['a', 'd', 's', 'w', 'q', 'e']) fire(key)
    expect(battle).toEqual([
      { player: 1, command: 'left' },
      { player: 1, command: 'right' },
      { player: 1, command: 'drop' },
      { player: 1, command: 'hardDrop' },
      { player: 1, command: 'rotateLeft' },
      { player: 1, command: 'rotateRight' },
    ])
    expect(shared).toEqual([])
  })

  it("KB49-KM-02: P2 キー (矢印 / ',' / '.') はバトルチャンネルへ player=2 で流れ、共有へは流れない", () => {
    registerBattle()
    for (const key of [
      'ArrowLeft',
      'ArrowRight',
      'ArrowDown',
      'ArrowUp',
      ',',
      '.',
    ])
      fire(key)
    expect(battle).toEqual([
      { player: 2, command: 'left' },
      { player: 2, command: 'right' },
      { player: 2, command: 'drop' },
      { player: 2, command: 'hardDrop' },
      { player: 2, command: 'rotateLeft' },
      { player: 2, command: 'rotateRight' },
    ])
    expect(shared).toEqual([])
  })

  it('KB49-KM-03: 大文字 (A D S W Q E) は小文字と同じバトルコマンドになる', () => {
    registerBattle()
    for (const key of ['A', 'D', 'S', 'W', 'Q', 'E']) fire(key)
    expect(battle).toEqual([
      { player: 1, command: 'left' },
      { player: 1, command: 'right' },
      { player: 1, command: 'drop' },
      { player: 1, command: 'hardDrop' },
      { player: 1, command: 'rotateLeft' },
      { player: 1, command: 'rotateRight' },
    ])
    expect(shared).toEqual([])
  })

  it("KB49-KM-04: Shift+',' / Shift+'.' の '<' / '>' も P2 の回転になる", () => {
    registerBattle()
    fire('<')
    fire('>')
    expect(battle).toEqual([
      { player: 2, command: 'rotateLeft' },
      { player: 2, command: 'rotateRight' },
    ])
    expect(shared).toEqual([])
  })

  it('KB49-KM-05: どちらのマップにも無いキーは通知も preventDefault もされない', () => {
    registerBattle()
    const events = ['b', 'f', '/', '5', 'g', 'h'].map(key => fire(key))
    expect(battle).toEqual([])
    expect(shared).toEqual([])
    for (const ev of events) expect(ev.defaultPrevented).toBe(false)
  })

  it('KB49-KM-06: バトルハンドラ未登録ではバトル専用キーは完全無反応 (通知なし・preventDefault なし)', () => {
    const events = [
      'a',
      'd',
      's',
      'w',
      'q',
      'e',
      ',',
      '.',
      'A',
      'D',
      'S',
      'W',
      'Q',
      'E',
      '<',
      '>',
    ].map(key => fire(key))
    expect(battle).toEqual([])
    expect(shared).toEqual([])
    for (const ev of events) expect(ev.defaultPrevented).toBe(false)
  })

  it('KB49-KM-07: バトルハンドラ未登録では矢印キーは従来通り共有ストリームへ落ちる', () => {
    const events = ['ArrowLeft', 'ArrowDown', 'ArrowUp'].map(key => fire(key))
    expect(shared).toEqual(['left', 'drop', 'hardDrop'])
    expect(battle).toEqual([])
    for (const ev of events) expect(ev.defaultPrevented).toBe(true)
  })

  it('KB49-KM-08: バトル対象キーは preventDefault される', () => {
    registerBattle()
    for (const key of ['a', 'ArrowRight', ',']) {
      expect(fire(key).defaultPrevented).toBe(true)
    }
  })

  it('KB49-KM-09: unsubscribe 後はバトルチャンネルが完全に消える', () => {
    const unsub = registerBattle()
    fire('a')
    expect(battle).toEqual([{ player: 1, command: 'left' }])
    unsub()
    const evA = fire('a')
    fire('ArrowLeft')
    expect(battle).toEqual([{ player: 1, command: 'left' }]) // 増えない
    expect(evA.defaultPrevented).toBe(false)
  })

  it('KB49-KM-10: drop / hardDrop のリピートは両プレイヤーとも抑制され、preventDefault は維持される (Issue #129)', () => {
    registerBattle()
    fire('s')
    const suppressedP1Drop = fire('s', { repeat: true })
    fire('s', { repeat: true })
    fire('w')
    fire('w', { repeat: true })
    fire('ArrowDown')
    const suppressedP2Drop = fire('ArrowDown', { repeat: true })
    fire('ArrowUp')
    fire('ArrowUp', { repeat: true })
    expect(battle).toEqual([
      { player: 1, command: 'drop' },
      { player: 1, command: 'hardDrop' },
      { player: 2, command: 'drop' },
      { player: 2, command: 'hardDrop' },
    ])
    expect(suppressedP1Drop.defaultPrevented).toBe(true)
    expect(suppressedP2Drop.defaultPrevented).toBe(true)
  })

  it('KB49-KM-11: left / right のリピートは両プレイヤーとも素通しする', () => {
    registerBattle()
    fire('a')
    fire('a', { repeat: true })
    fire('a', { repeat: true })
    fire('ArrowLeft')
    fire('ArrowLeft', { repeat: true })
    expect(battle).toEqual([
      { player: 1, command: 'left' },
      { player: 1, command: 'left' },
      { player: 1, command: 'left' },
      { player: 2, command: 'left' },
      { player: 2, command: 'left' },
    ])
  })

  it('KB49-KM-12: フォーム入力へのバトルキーはゲームコマンド化せず preventDefault もしない (Issue #187)', () => {
    registerBattle()
    const input = document.createElement('input')
    document.body.appendChild(input)
    const evA = new KeyboardEvent('keydown', {
      key: 'a',
      bubbles: true,
      cancelable: true,
    })
    input.dispatchEvent(evA)
    const evArrow = new KeyboardEvent('keydown', {
      key: 'ArrowLeft',
      bubbles: true,
      cancelable: true,
    })
    input.dispatchEvent(evArrow)
    expect(battle).toEqual([])
    expect(shared).toEqual([])
    expect(evA.defaultPrevented).toBe(false)
    expect(evArrow.defaultPrevented).toBe(false)
    input.remove()
  })
})
