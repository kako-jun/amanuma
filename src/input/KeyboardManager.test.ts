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

  it('ArrowDown → keydown で dropStart、keyup で dropEnd (Issue #363)', () => {
    fire('ArrowDown')
    expect(received).toEqual(['dropStart'])
    window.dispatchEvent(
      new KeyboardEvent('keyup', { key: 'ArrowDown', bubbles: true })
    )
    expect(received).toEqual(['dropStart', 'dropEnd'])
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
    // keydown → keyup → keydown の系列で dropStart / dropEnd / dropStart
    // の 3 回が通知される (Issue #363: keyup 無しの 2 連 keydown は
    // 押下集合で重複排除され dropStart は 1 回だけ)。
    fire('ArrowDown')
    window.dispatchEvent(
      new KeyboardEvent('keyup', { key: 'ArrowDown', bubbles: true })
    )
    fire('ArrowDown')
    m.detach()
    expect(spy).toHaveBeenCalledTimes(3)
    expect(spy).toHaveBeenNthCalledWith(1, 'dropStart')
    expect(spy).toHaveBeenNthCalledWith(2, 'dropEnd')
    expect(spy).toHaveBeenNthCalledWith(3, 'dropStart')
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

  it('KB-N02: Numpad2 (key="2") → dropStart、keyup で dropEnd (code 優先で select2 にならない, Issue #363)', () => {
    fireKey('2', 'Numpad2')
    expect(received).toEqual(['dropStart'])
    window.dispatchEvent(
      new KeyboardEvent('keyup', {
        key: '2',
        code: 'Numpad2',
        bubbles: true,
      })
    )
    expect(received).toEqual(['dropStart', 'dropEnd'])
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
 * 'dropStart' / 'hardDrop' は「1 回の押下 = 対象ブロックへの 1 回の操作」
 * であり、キーを押し続けたときに OS が連発するリピート keydown
 * (repeat: true) は新しい押下ではない。リピートを開始として通知すると、
 * 前ブロック宛ての長押しの残りがスポーン直後の次ブロックへ効いてしまう。
 * リピートは dropStart / hardDrop に限り通知しない (Issue #363 で drop は
 * dropStart/dropEnd の対コマンド化し、開始は初回押下のみ、終了は keyup)。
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

  it('KM129-01: ArrowDown のリピートは dropStart を再通知しない (初回のみ、preventDefault は維持)', () => {
    fireKey('ArrowDown')
    const ev = fireKey('ArrowDown', '', true)
    fireKey('ArrowDown', '', true)
    expect(received).toEqual(['dropStart'])
    // 通知しなくてもスクロール抑制は維持する (押し続けで画面が動かない)。
    expect(ev.defaultPrevented).toBe(true)
  })

  it('KM129-02: ArrowUp のリピートは hardDrop を再通知しない', () => {
    fireKey('ArrowUp')
    fireKey('ArrowUp', '', true)
    fireKey('ArrowUp', '', true)
    expect(received).toEqual(['hardDrop'])
  })

  it('KM129-03: テンキー Numpad2 / Numpad8 のリピートも dropStart / hardDrop を再通知しない', () => {
    fireKey('2', 'Numpad2')
    fireKey('2', 'Numpad2', true)
    fireKey('8', 'Numpad8')
    fireKey('8', 'Numpad8', true)
    expect(received).toEqual(['dropStart', 'hardDrop'])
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

  it('KM129-06: リピートでない ArrowDown は keyup を挟むごとに dropStart を通知する (離して再押下, Issue #363)', () => {
    // keyup を挟まない 2 連 keydown は押下集合で重複排除され 1 回だけ。
    // keyup で dropEnd が出て初めて、次の keydown が新しい開始になる。
    fireKey('ArrowDown')
    window.dispatchEvent(
      new KeyboardEvent('keyup', { key: 'ArrowDown', bubbles: true })
    )
    fireKey('ArrowDown')
    expect(received).toEqual(['dropStart', 'dropEnd', 'dropStart'])
  })

  it('KM129-07: タップ相当の押下は dropStart をちょうど 1 回通知し、間のリピートは挟まず、keyup で dropEnd、再押下で再び dropStart (Issue #363)', () => {
    // 1 回の押下 (keydown 本体 + OS リピート連発) では dropStart は 1 回だけ。
    fireKey('ArrowDown')
    fireKey('ArrowDown', '', true)
    fireKey('ArrowDown', '', true)
    expect(received).toEqual(['dropStart'])
    // KeyboardManager は keyup も購読する (Issue #363): 離すと dropEnd が
    // 通知され、改めて押すと新しい押下として dropStart が再度通知される。
    window.dispatchEvent(
      new KeyboardEvent('keyup', { key: 'ArrowDown', bubbles: true })
    )
    expect(received).toEqual(['dropStart', 'dropEnd'])
    fireKey('ArrowDown')
    expect(received).toEqual(['dropStart', 'dropEnd', 'dropStart'])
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
    // 's' は dropStart のみ: keyup を発行していないため dropEnd は
    // 含まれない (Issue #363)。
    expect(battle).toEqual([
      { player: 1, command: 'left' },
      { player: 1, command: 'right' },
      { player: 1, command: 'dropStart' },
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
    // ArrowDown は dropStart のみ (keyup 未発行のため dropEnd なし)。
    expect(battle).toEqual([
      { player: 2, command: 'left' },
      { player: 2, command: 'right' },
      { player: 2, command: 'dropStart' },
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
      { player: 1, command: 'dropStart' },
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
    expect(shared).toEqual(['left', 'dropStart', 'hardDrop'])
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

  it('KB49-KM-10: dropStart / hardDrop のリピートは両プレイヤーとも抑制され、preventDefault は維持される (Issue #129 / #363)', () => {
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
      { player: 1, command: 'dropStart' },
      { player: 1, command: 'hardDrop' },
      { player: 2, command: 'dropStart' },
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

/**
 * Issue #363 の新規観点: 複数 ↓ 系キーの同時押しと、押下記録なしの keyup。
 *
 * ↓ 系キーはスコープ (shared / battle:1 / battle:2) ごとに押下集合で
 * 管理され、スコープ内で最初の keydown だけが dropStart、最後の keyup
 * だけが dropEnd になる。押下記録の無い keyup は何も通知しない。
 */
describe('KeyboardManager の長押し対コマンドの合成 (Issue #363)', () => {
  let manager: KeyboardManager
  let received: KeyboardCommand[]
  let battle: BattleKeyboardCommand[]

  beforeEach(() => {
    manager = new KeyboardManager()
    received = []
    battle = []
    manager.onCommand(cmd => received.push(cmd))
    manager.attach(window)
  })

  afterEach(() => {
    manager.detach()
  })

  function down(key: string, code = ''): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key,
        code,
        bubbles: true,
        cancelable: true,
      })
    )
  }
  function up(key: string, code = ''): void {
    window.dispatchEvent(
      new KeyboardEvent('keyup', { key, code, bubbles: true, cancelable: true })
    )
  }

  it('KM363-01: ArrowDown と Numpad2 の同時押しでは、先に離した方で dropEnd は出ず、最後の keyup で初めて dropEnd が出る', () => {
    down('ArrowDown')
    expect(received).toEqual(['dropStart'])
    // 2 本目の ↓ 系キーは新たな開始ではない (dropStart は増えない)。
    down('2', 'Numpad2')
    expect(received).toEqual(['dropStart'])
    // 先に ArrowDown を離しても Numpad2 が押下中のため dropEnd は出ない。
    up('ArrowDown')
    expect(received).toEqual(['dropStart'])
    // 最後の 1 つを離した時点で初めて dropEnd。
    up('2', 'Numpad2')
    expect(received).toEqual(['dropStart', 'dropEnd'])
  })

  it('KM363-02: 押下記録なしの単独 keyup では dropEnd は出ない', () => {
    up('ArrowDown')
    up('2', 'Numpad2')
    expect(received).toEqual([])
  })

  it('KM363-03: detach 後の keyup では dropEnd は出ず、detach で押下集合が破棄されるため再 attach 後の keyup も誤発火しない', () => {
    down('ArrowDown')
    expect(received).toEqual(['dropStart'])
    manager.detach()
    // detach 中は購読自体が無い。
    up('ArrowDown')
    expect(received).toEqual(['dropStart'])
    // 再 attach 後も、破棄された押下記録に対応する keyup は無発火。
    manager.attach(window)
    up('ArrowDown')
    expect(received).toEqual(['dropStart'])
    // 新しい押下は通常通り対コマンドになる。
    down('ArrowDown')
    up('ArrowDown')
    expect(received).toEqual(['dropStart', 'dropStart', 'dropEnd'])
  })

  it('KM363-05: バトルキーを押したままハンドラを解除して離しても、再登録後の同じキーの押下で dropStart が発火する (s)', () => {
    const unsubBattle = manager.onBattleCommand(cmd => battle.push(cmd))
    down('s')
    expect(battle).toEqual([{ player: 1, command: 'dropStart' }])
    // シーン遷移相当: バトルハンドラを解除してからキーを離す。
    // keyup 時点ではバトル分岐の通知先が無いが、押下記録は解放される。
    unsubBattle()
    up('s')
    expect(battle).toEqual([{ player: 1, command: 'dropStart' }])
    // 次のバトルでハンドラを再登録し、同じキーを押すと通常通り発火する。
    manager.onBattleCommand(cmd => battle.push(cmd))
    down('s')
    expect(battle).toEqual([
      { player: 1, command: 'dropStart' },
      { player: 1, command: 'dropStart' },
    ])
    up('s')
    expect(battle).toEqual([
      { player: 1, command: 'dropStart' },
      { player: 1, command: 'dropStart' },
      { player: 1, command: 'dropEnd' },
    ])
  })

  it('KM363-06: バトルキーを押したままハンドラを解除して離しても、再登録後の同じキーの押下で dropStart が発火する (ArrowDown)', () => {
    const unsubBattle = manager.onBattleCommand(cmd => battle.push(cmd))
    down('ArrowDown')
    expect(battle).toEqual([{ player: 2, command: 'dropStart' }])
    unsubBattle()
    up('ArrowDown')
    expect(battle).toEqual([{ player: 2, command: 'dropStart' }])
    // 共有側へも dropEnd / dropStart が漏れていないこと。
    expect(received).toEqual([])
    manager.onBattleCommand(cmd => battle.push(cmd))
    down('ArrowDown')
    expect(battle).toEqual([
      { player: 2, command: 'dropStart' },
      { player: 2, command: 'dropStart' },
    ])
    up('ArrowDown')
    expect(battle).toEqual([
      { player: 2, command: 'dropStart' },
      { player: 2, command: 'dropStart' },
      { player: 2, command: 'dropEnd' },
    ])
  })

  it('KM363-07: 共有で押した ArrowDown をバトルハンドラ登録中に離しても、押下記録が残らず次の共有押下で dropStart が発火する', () => {
    down('ArrowDown')
    expect(received).toEqual(['dropStart'])
    // シーン遷移相当: 押したままバトルハンドラが登録され、その状態で
    // 離す。keyup がバトル分岐に遮られても共有の押下記録は解放される。
    const unsubBattle = manager.onBattleCommand(cmd => battle.push(cmd))
    up('ArrowDown')
    expect(received).toEqual(['dropStart', 'dropEnd'])
    expect(battle).toEqual([])
    unsubBattle()
    down('ArrowDown')
    expect(received).toEqual(['dropStart', 'dropEnd', 'dropStart'])
    up('ArrowDown')
    expect(received).toEqual(['dropStart', 'dropEnd', 'dropStart', 'dropEnd'])
  })

  it('KM363-04: バトルでもプレイヤーごとに独立 — P1 の s と P2 の ArrowDown は互いの dropEnd を早めない', () => {
    manager.onBattleCommand(cmd => battle.push(cmd))
    down('s')
    down('ArrowDown')
    expect(battle).toEqual([
      { player: 1, command: 'dropStart' },
      { player: 2, command: 'dropStart' },
    ])
    // P2 を離しても P1 の保持は続く (P1 の dropEnd は出ない)。
    up('ArrowDown')
    expect(battle).toEqual([
      { player: 1, command: 'dropStart' },
      { player: 2, command: 'dropStart' },
      { player: 2, command: 'dropEnd' },
    ])
    up('s')
    expect(battle).toEqual([
      { player: 1, command: 'dropStart' },
      { player: 2, command: 'dropStart' },
      { player: 2, command: 'dropEnd' },
      { player: 1, command: 'dropEnd' },
    ])
    expect(received).toEqual([])
  })
})
