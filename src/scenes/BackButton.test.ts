/**
 * BackButton のユニットテスト (Issue #134)。
 *
 * 左上の「もどる」は素のテキスト (枠・塗りなし) で、タップで呼び出し側の
 * コールバックを 1 回だけ叩くこと、hover で下線が出ることを固定する。
 * pointertap は対象の Text へ直接 emit する方式 (OptionsScene.test.ts と同じ)。
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Graphics, Rectangle, Text, type FederatedPointerEvent } from 'pixi.js'
import { BackButton, LABEL_WIDTH_PX, LABEL_X } from './BackButton'
import { BACK_BUTTON_HIT_WIDTH_PX, BACK_BUTTON_ROW_HEIGHT_PX } from './layout'
import { UI_SECONDARY, UI_TEXT_PRIMARY } from '../constants/colors'

describe('BackButton (Issue #134)', () => {
  const buttons: BackButton[] = []

  afterEach(() => {
    for (const b of buttons.splice(0)) {
      if (!b.destroyed) b.destroy()
    }
  })

  function makeButton(): {
    button: BackButton
    onTap: ReturnType<typeof vi.fn>
  } {
    const onTap = vi.fn()
    const button = new BackButton(onTap)
    buttons.push(button)
    return { button, onTap }
  }

  function labelOf(button: BackButton): Text {
    const label = button.children.find(c => c instanceof Text)
    if (!label) throw new Error('label Text not found')
    return label as Text
  }

  function underlineOf(button: BackButton): Graphics {
    const g = button.children.find(c => c instanceof Graphics)
    if (!g) throw new Error('underline Graphics not found')
    return g as Graphics
  }

  it('BB134-T01: ラベルは「もどる」の素テキストで、タップ判定は行高 46px', () => {
    const { button } = makeButton()
    const label = labelOf(button)
    expect(label.text).toBe('もどる')
    const hit = label.hitArea as Rectangle | null
    expect(hit?.height).toBe(BACK_BUTTON_ROW_HEIGHT_PX)
    expect(hit?.width).toBe(BACK_BUTTON_HIT_WIDTH_PX)
  })

  it('BB134-T02: タップで onTap が呼ばれる', () => {
    const { button, onTap } = makeButton()
    labelOf(button).emit('pointertap', {} as FederatedPointerEvent)
    expect(onTap).toHaveBeenCalledTimes(1)
  })

  it('BB134-T03: hover で下線が出て、離れると消える', () => {
    const { button } = makeButton()
    const label = labelOf(button)
    const underline = underlineOf(button)
    expect(underline.alpha).toBe(0)
    label.emit('pointerover', {} as FederatedPointerEvent)
    expect(underline.alpha).toBeCloseTo(0.85)
    label.emit('pointerout', {} as FederatedPointerEvent)
    expect(underline.alpha).toBe(0)
  })

  it('BB134-T04: 子はラベル Text と下線 Graphics の 2 つだけ、下線は初期 alpha 0', () => {
    const { button } = makeButton()
    expect(button.children).toHaveLength(2)
    expect(button.children[0]).toBeInstanceOf(Text)
    expect(button.children[1]).toBeInstanceOf(Graphics)
    expect(underlineOf(button).alpha).toBe(0)
  })

  it('BB134-T05: ラベルのスタイルは Inter 20px / weight 600 / letterSpacing 6 / UI_TEXT_PRIMARY', () => {
    const { button } = makeButton()
    const style = labelOf(button).style
    expect(style.fontFamily).toContain('Inter')
    expect(style.fontSize).toBe(20)
    expect(style.fontWeight).toBe('600')
    expect(style.letterSpacing).toBe(6)
    expect(style.fill).toBe(UI_TEXT_PRIMARY)
  })

  it('BB134-T06: hitArea は (0, -23) 起点、ラベルは anchor (0, 0.5) で (3, 23)', () => {
    const { button } = makeButton()
    const label = labelOf(button)
    const hit = label.hitArea as Rectangle | null
    expect(hit?.x).toBe(0)
    expect(hit?.y).toBe(-BACK_BUTTON_ROW_HEIGHT_PX / 2)
    expect(label.anchor.x).toBe(0)
    expect(label.anchor.y).toBe(0.5)
    // LABEL_X の実値をここで固定する (layout.test.ts の判定矩形モデルが
    // この値に依存するため、公開値がずれれば本テストで検出する)。
    expect(LABEL_X).toBe(3)
    expect(label.x).toBe(3)
    expect(label.y).toBe(BACK_BUTTON_ROW_HEIGHT_PX / 2)
  })

  it('BB134-T07: 2 回タップすれば onTap は 2 回呼ばれる (デバウンス / ラッチなし)', () => {
    const { button, onTap } = makeButton()
    const label = labelOf(button)
    label.emit('pointertap', {} as FederatedPointerEvent)
    label.emit('pointertap', {} as FederatedPointerEvent)
    expect(onTap).toHaveBeenCalledTimes(2)
  })

  it('BB134-T08: タップを受けるのはラベルだけ (下線は素通り)', () => {
    const { button, onTap } = makeButton()
    const label = labelOf(button)
    const underline = underlineOf(button)
    expect(label.eventMode).toBe('static')
    expect(label.cursor).toBe('pointer')
    expect(underline.listenerCount('pointertap')).toBe(0)
    underline.emit('pointertap', {} as FederatedPointerEvent)
    expect(onTap).not.toHaveBeenCalled()
  })

  it('BB134-T09: hover でラベルがシアングローになり、離れると基本スタイルに戻る', () => {
    const { button } = makeButton()
    const label = labelOf(button)
    expect(label.style.fill).toBe(UI_TEXT_PRIMARY)
    expect(label.style.dropShadow).toBeNull()
    label.emit('pointerover', {} as FederatedPointerEvent)
    expect(label.style.fill).toBe(0xd9fbff)
    const shadow = label.style.dropShadow as { color?: unknown } | null
    expect(shadow).not.toBeNull()
    expect(shadow?.color).toBe(UI_SECONDARY)
    label.emit('pointerout', {} as FederatedPointerEvent)
    expect(label.style.fill).toBe(UI_TEXT_PRIMARY)
    expect(label.style.dropShadow).toBeNull()
  })

  it('BB134-T10: hover 中のタップ後、離れるとスタイルと下線は初期状態に戻る', () => {
    const { button, onTap } = makeButton()
    const label = labelOf(button)
    const underline = underlineOf(button)
    label.emit('pointerover', {} as FederatedPointerEvent)
    label.emit('pointertap', {} as FederatedPointerEvent)
    label.emit('pointerout', {} as FederatedPointerEvent)
    expect(onTap).toHaveBeenCalledTimes(1)
    expect(label.style.fill).toBe(UI_TEXT_PRIMARY)
    expect(label.style.dropShadow).toBeNull()
    expect(underline.alpha).toBe(0)
  })

  it('BB134-T11: 生成と destroy では onTap は呼ばれず、destroy は例外なく完了する', () => {
    const { button, onTap } = makeButton()
    expect(onTap).not.toHaveBeenCalled()
    expect(() => button.destroy()).not.toThrow()
    expect(onTap).not.toHaveBeenCalled()
  })

  it('BB134-T12: 下線は (3, 行中心+17) から LABEL_WIDTH_PX の長さで引かれる', () => {
    const { button } = makeButton()
    const underline = underlineOf(button)
    // LABEL_WIDTH_PX は推定値: 全角 3 字 × 20px + 字間の letter-spacing
    // 6px × 2 箇所 = 72 (BackButton.ts の導出コメント参照)。ラベルや
    // スタイルを変えたら、この値と下線の追随を意図的に見直すこと。
    expect(LABEL_WIDTH_PX).toBe(72)
    // 線幅 1 の stroke は bounds を両側へ 0.5 ずつ広げる
    // (OptionsScene.test.ts の下線 bounds 観測と同じ流儀)。
    const b = underline.getLocalBounds()
    const lineY = BACK_BUTTON_ROW_HEIGHT_PX / 2 + 17
    expect(b.minX).toBeCloseTo(3 - 0.5, 5)
    expect(b.maxX).toBeCloseTo(3 + LABEL_WIDTH_PX + 0.5, 5)
    // stroke 分を除いた線そのものの長さが LABEL_WIDTH_PX に一致する。
    expect(b.maxX - b.minX - 1).toBeCloseTo(LABEL_WIDTH_PX, 5)
    expect(b.minY).toBeCloseTo(lineY - 0.5, 5)
    expect(b.maxY).toBeCloseTo(lineY + 0.5, 5)
    expect((b.minY + b.maxY) / 2).toBeCloseTo(lineY, 5)
  })

  it('BB204-T01: プレイヤー向けラベルに「戻る」表記が残っていない (#204)', () => {
    // src/ 配下の全ソース (*.ts、テストを除く) を再帰的に走査し、
    // 「戻る」で始まる文字列リテラル ('戻る'、'戻る (Esc)' 等) が
    // 残っていないことを固定する。素の部分文字列「戻る」は対象に
    // しない: コメント内の動詞 (書き戻る、タイトルへ戻る等) は
    // 正当であり、弾いてはならない。文字列連結で組み立てたラベル
    // ('戻' + 'る') はこの pin では捕捉できない (既知の残余)。
    // src/scenes/ のテストは jsdom 環境で走るため import.meta.url が
    // file スキームにならない (visit-counter.test.ts の静的ガードと同じ事情)。
    // リポジトリルート (npm test の実行ディレクトリ) から相対で読む。
    const collect = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) return collect(path)
        return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')
          ? [path]
          : []
      })
    const sources = collect('src')
    expect(sources.length).toBeGreaterThan(0)
    for (const path of sources) {
      const content = readFileSync(path, 'utf8')
      expect(content, path).not.toMatch(/['"`]戻る/)
    }
  })
})
