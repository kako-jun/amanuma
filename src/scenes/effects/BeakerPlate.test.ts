/**
 * BeakerPlate / PlayerBoard のガラス実在感レイヤー (Issue #79) のテスト。
 * テスト設計の観点番号 (B79-*) と対応付けてある。
 *
 * plates モジュールはモックし、getter の戻り (テクスチャ有無) を
 * テストごとに差し替える (DT-1〜DT-3 の条件表を直接制御するため)。
 * テクスチャ実物は jsdom の canvas から作る実 Texture で、Sprite の
 * 幾何 (scale / width / height) が実挙動で検証できるようにする。
 * 定数・純粋関数 (BEAKER_INNER 等) は importOriginal で実物を残すため、
 * layout.ts 経由の幾何も実値で動く。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Container, Texture, TilingSprite, type Application } from 'pixi.js'

const texState = vi.hoisted(() => ({
  beaker: null as Texture | null,
  caustics: null as Texture | null,
  feather: null as Texture | null,
  // Issue #111: 屈折テクスチャは向き別センチネル (寸法も別にする)。
  refractedPortrait: null as Texture | null,
  refractedLandscape: null as Texture | null,
  waterMask: null as Texture | null,
  shadow: null as Texture | null,
  baseGlass: null as Texture | null,
}))

vi.mock('../../assets/plates', async importOriginal => {
  const orig = await importOriginal<typeof import('../../assets/plates')>()
  return {
    ...orig,
    getBeakerTexture: () => texState.beaker,
    getFeatherTexture: () => texState.feather,
    getCausticsTexture: () => texState.caustics,
    // 向きキーの厳密モック (Issue #111): フォールバックは実 getter の
    // 契約として plates.test.ts 側で固定済みのため、ここでは向き選択
    // そのものを観測できるよう、聞かれた向きのセンチネルだけを返す。
    getRefractedGameTexture: (orientation: 'portrait' | 'landscape') =>
      orientation === 'landscape'
        ? texState.refractedLandscape
        : texState.refractedPortrait,
    getWaterRegionMaskTexture: () => texState.waterMask,
    getContactShadowTexture: () => texState.shadow,
    getBaseGlassTexture: () => texState.baseGlass,
  }
})

import { BeakerPlate, CONTACT_SHADOW_ALPHA } from './BeakerPlate'
import { PlayerBoard } from '../PlayerBoard'
import { VersusScene } from '../VersusScene'
import { GameScene } from '../GameScene'
import {
  contactShadowRect,
  refractionSpritePlacement,
  type BackdropContext,
} from '../layout'
import { createInitialGameState } from '../../types/GameState'

const BOARD_W = 240
const BOARD_H = 480
const CTX: BackdropContext = {
  boardViewX: 280,
  boardViewY: 103.7959,
  viewW: 800,
  viewH: 650,
}

function makeTexture(width: number, height: number): Texture {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return Texture.from(canvas)
}

function plateOf(pb: PlayerBoard): BeakerPlate {
  return (pb as unknown as { plate: BeakerPlate }).plate
}

describe('BeakerPlate / PlayerBoard (Issue #79)', () => {
  const disposables: { destroy: () => void }[] = []

  beforeEach(() => {
    texState.beaker = makeTexture(504, 1064)
    texState.caustics = makeTexture(768, 768)
    texState.feather = makeTexture(256, 512)
    texState.refractedPortrait = makeTexture(512, 1024)
    texState.refractedLandscape = makeTexture(1024, 1024)
    texState.waterMask = makeTexture(256, 512)
    texState.shadow = makeTexture(256, 64)
    texState.baseGlass = makeTexture(1, 256)
  })

  afterEach(() => {
    for (const d of disposables.splice(0)) {
      try {
        d.destroy()
      } catch {
        // 破棄済みでも後片付けは続ける。
      }
    }
  })

  function makePlate(): BeakerPlate {
    const plate = new BeakerPlate(BOARD_W, BOARD_H)
    disposables.push(plate)
    return plate
  }

  function makeBoard(): PlayerBoard {
    const pb = new PlayerBoard({}, null, { rng: () => 0 })
    disposables.push({
      destroy: () => {
        if (!pb.destroyed) pb.destroy()
      },
    })
    return pb
  }

  // ------------------------------------------------------------------
  // DT-1 屈折スプライト
  // ------------------------------------------------------------------

  it('B79-01 (DT-1 行1): backdropContext 未設定では屈折 sprite / mask ともに null', () => {
    const plate = makePlate()
    expect(plate.getRefractionSprite()).toBeNull()
    expect(plate.getRefractionMask()).toBeNull()
  })

  it('B79-02 (DT-1 行2): 屈折テクスチャが無ければ context を設定しても sprite / mask ともに null (注: このモックは向き間フォールバックを持たない厳密モックであり、実 getter のフォールバック挙動は plates.test.ts で担保する)', () => {
    // 前提の注意: ここの plates モックは要求された向きのセンチネルだけを
    // 返し、もう一方の向きへのフォールバックはしない。実 getter
    // (getRefractedGameTexture) は欠けた向きをもう一方で補うため、
    // この「null なら sprite / mask も null」という前提はこのモック
    // に対してのみ成り立つ。実 getter のフォールバック挙動そのものは
    // plates.test.ts 側で固定している。
    texState.refractedLandscape = null
    const plate = makePlate()
    plate.setBackdropContext(CTX)
    expect(plate.getRefractionSprite()).toBeNull()
    expect(plate.getRefractionMask()).toBeNull()
  })

  it('B79-03 (DT-1 行3): beaker テクスチャが無く plateTransform が無ければ sprite / mask ともに null', () => {
    texState.beaker = null
    const plate = makePlate()
    plate.setBackdropContext(CTX)
    expect(plate.getRefractionSprite()).toBeNull()
    expect(plate.getRefractionMask()).toBeNull()
  })

  it('B79-04 (DT-1 行4): 水域マスク生成が失敗すると sprite も null のまま (原子性)', () => {
    texState.waterMask = null
    const plate = makePlate()
    plate.setBackdropContext(CTX)
    expect(plate.getRefractionSprite()).toBeNull()
    expect(plate.getRefractionMask()).toBeNull()
  })

  it('B79-05 (DT-1 行5) / T111-F2: 条件が揃うと sprite / mask が生成され、横長 context では横長センチネルが使われ、sprite.mask === mask、配置は refractionSpritePlacement と一致する', () => {
    const plate = makePlate()
    plate.setBackdropContext(CTX)
    const sprite = plate.getRefractionSprite()
    const mask = plate.getRefractionMask()
    expect(sprite).not.toBeNull()
    expect(mask).not.toBeNull()
    // CTX は横長 (800×650) なので横長 variant が選ばれる (Issue #111)。
    expect(sprite!.texture).toBe(texState.refractedLandscape)
    expect(sprite!.mask).toBe(mask)
    const placement = refractionSpritePlacement({
      boardViewX: CTX.boardViewX,
      boardViewY: CTX.boardViewY,
      viewW: CTX.viewW,
      viewH: CTX.viewH,
      envWidth: 1024,
      envHeight: 1024,
    })
    expect(sprite!.x).toBeCloseTo(placement.x, 10)
    expect(sprite!.y).toBeCloseTo(placement.y, 10)
    expect(sprite!.scale.x).toBeCloseTo(placement.scale, 10)
    expect(sprite!.scale.y).toBeCloseTo(placement.scale, 10)
    // マスク変換は plateTransform (back スプライトの変換) と一致する。
    const back = plate.getBackSprite()!
    expect(mask!.x).toBeCloseTo(back.x, 10)
    expect(mask!.y).toBeCloseTo(back.y, 10)
    expect(mask!.width).toBeCloseTo(back.width, 6)
    expect(mask!.height).toBeCloseTo(back.height, 6)
  })

  it('B79-06: 屈折マスクの x/y/width/height は back のフェザーマスクと同一変換', () => {
    const plate = makePlate()
    plate.setBackdropContext(CTX)
    const mask = plate.getRefractionMask()!
    const featherMask = plate.getBackMask()!
    expect(mask.x).toBeCloseTo(featherMask.x, 10)
    expect(mask.y).toBeCloseTo(featherMask.y, 10)
    expect(mask.width).toBeCloseTo(featherMask.width, 6)
    expect(mask.height).toBeCloseTo(featherMask.height, 6)
  })

  it('B79-07: setBackdropContext を異なる原点で2回呼ぶと、sprite は同一インスタンスのまま配置だけ更新される', () => {
    const plate = makePlate()
    plate.setBackdropContext(CTX)
    const sprite = plate.getRefractionSprite()!
    const mask = plate.getRefractionMask()!
    const firstX = sprite.x
    const firstY = sprite.y
    plate.setBackdropContext({ ...CTX, boardViewX: CTX.boardViewX + 40 })
    expect(plate.getRefractionSprite()).toBe(sprite)
    expect(plate.getRefractionMask()).toBe(mask)
    expect(sprite.x).toBeCloseTo(firstX - 40, 10)
    expect(sprite.y).toBeCloseTo(firstY, 10)
  })

  it('B79-23 (レビュー N3): 再設定では sprite / mask は同一インスタンスのままテクスチャが差し替わり、生成失敗時は既存 sprite / mask が維持される', () => {
    const plate = makePlate()
    plate.setBackdropContext(CTX)
    const sprite = plate.getRefractionSprite()!
    const mask = plate.getRefractionMask()!
    const firstTex = texState.refractedLandscape
    const firstMaskTex = texState.waterMask
    expect(sprite.texture).toBe(firstTex)
    expect(mask.texture).toBe(firstMaskTex)

    // loadPlates() 再実行相当: テクスチャが差し替わったら追随する。
    const secondTex = makeTexture(512, 512)
    const secondMaskTex = makeTexture(128, 256)
    texState.refractedLandscape = secondTex
    texState.waterMask = secondMaskTex
    plate.setBackdropContext(CTX)
    expect(plate.getRefractionSprite()).toBe(sprite)
    expect(sprite.texture).toBe(secondTex)
    expect(plate.getRefractionMask()).toBe(mask)
    expect(mask.texture).toBe(secondMaskTex)

    // 生成失敗時は参照を落とさず、装着済み sprite が孤児化しない。
    texState.refractedLandscape = null
    plate.setBackdropContext(CTX)
    expect(plate.getRefractionSprite()).toBe(sprite)
    expect(plate.getRefractionMask()).toBe(mask)
    expect(sprite.texture).toBe(secondTex)
    expect(mask.texture).toBe(secondMaskTex)
  })

  // ------------------------------------------------------------------
  // Issue #111: 屈折テクスチャの向き選択 (T111-F*)
  // ------------------------------------------------------------------

  const PORTRAIT_CTX: BackdropContext = {
    boardViewX: 60,
    boardViewY: 120,
    viewW: 420,
    viewH: 740,
  }

  it('T111-F1: 縦長 context (420×740) では縦長センチネルが使われ、配置はその寸法 (512×1024) から導かれる', () => {
    const plate = makePlate()
    plate.setBackdropContext(PORTRAIT_CTX)
    const sprite = plate.getRefractionSprite()
    expect(sprite).not.toBeNull()
    expect(sprite!.texture).toBe(texState.refractedPortrait)
    const placement = refractionSpritePlacement({
      boardViewX: PORTRAIT_CTX.boardViewX,
      boardViewY: PORTRAIT_CTX.boardViewY,
      viewW: PORTRAIT_CTX.viewW,
      viewH: PORTRAIT_CTX.viewH,
      envWidth: 512,
      envHeight: 1024,
    })
    expect(sprite!.x).toBeCloseTo(placement.x, 10)
    expect(sprite!.y).toBeCloseTo(placement.y, 10)
    expect(sprite!.scale.x).toBeCloseTo(placement.scale, 10)
    expect(sprite!.scale.y).toBeCloseTo(placement.scale, 10)
  })

  it('T111-F4: 同一プレートで向きが反転すると、sprite / mask は同一インスタンスのままテクスチャだけ差し替わる', () => {
    const plate = makePlate()
    plate.setBackdropContext(PORTRAIT_CTX)
    const sprite = plate.getRefractionSprite()!
    const mask = plate.getRefractionMask()!
    expect(sprite.texture).toBe(texState.refractedPortrait)

    plate.setBackdropContext(CTX)
    expect(plate.getRefractionSprite()).toBe(sprite)
    expect(plate.getRefractionMask()).toBe(mask)
    expect(sprite.texture).toBe(texState.refractedLandscape)
    expect(sprite.mask).toBe(mask)

    plate.setBackdropContext(PORTRAIT_CTX)
    expect(plate.getRefractionSprite()).toBe(sprite)
    expect(plate.getRefractionMask()).toBe(mask)
    expect(sprite.texture).toBe(texState.refractedPortrait)
  })

  it('T111-F5: 向きの屈折テクスチャが null なら、新規プレートではその向きの context で sprite / mask ともに null (注: このモックは向き間フォールバックを持たない厳密モックであり、実 getter のフォールバック挙動は plates.test.ts で担保する)', () => {
    // 前提の注意: ここの plates モックは要求された向きのセンチネルだけを
    // 返し、もう一方の向きへのフォールバックはしない。実 getter
    // (getRefractedGameTexture) は欠けた向きをもう一方で補うため、
    // 実 getter 経由ではこのケースでも sprite は null にならない。
    // このテストが固定するのは「モックが null を返したときにプレートが
    // sprite / mask を作らない」ことであり、実 getter のフォールバック
    // 挙動そのものは plates.test.ts 側で固定している。
    texState.refractedPortrait = null
    const portraitPlate = makePlate()
    portraitPlate.setBackdropContext(PORTRAIT_CTX)
    expect(portraitPlate.getRefractionSprite()).toBeNull()
    expect(portraitPlate.getRefractionMask()).toBeNull()

    texState.refractedLandscape = null
    const landscapePlate = makePlate()
    landscapePlate.setBackdropContext(CTX)
    expect(landscapePlate.getRefractionSprite()).toBeNull()
    expect(landscapePlate.getRefractionMask()).toBeNull()
  })

  it('T111-F6: 成功後にその向きの屈折が null になっても、既存 sprite / mask とテクスチャは維持される', () => {
    const plate = makePlate()
    plate.setBackdropContext(CTX)
    const sprite = plate.getRefractionSprite()!
    const mask = plate.getRefractionMask()!
    const wideTex = texState.refractedLandscape
    expect(sprite.texture).toBe(wideTex)

    texState.refractedLandscape = null
    plate.setBackdropContext(CTX)
    expect(plate.getRefractionSprite()).toBe(sprite)
    expect(plate.getRefractionMask()).toBe(mask)
    expect(sprite.texture).toBe(wideTex)
    expect(mask.texture).toBe(texState.waterMask)
  })

  // ------------------------------------------------------------------
  // DT-2 接地影
  // ------------------------------------------------------------------

  it('B79-08 (DT-2 行1): beaker テクスチャが無ければ接地影は null', () => {
    texState.beaker = null
    const plate = makePlate()
    expect(plate.getShadowSprite()).toBeNull()
  })

  it('B79-09 (DT-2 行2): 影テクスチャが生成できなければ接地影は null', () => {
    texState.shadow = null
    const plate = makePlate()
    expect(plate.getShadowSprite()).toBeNull()
  })

  it('B79-10 (DT-2 行3): 接地影は contactShadowRect の矩形で alpha 0.85', () => {
    const plate = makePlate()
    const sprite = plate.getShadowSprite()
    expect(sprite).not.toBeNull()
    const rect = contactShadowRect(BOARD_W, BOARD_H)
    expect(sprite!.x).toBeCloseTo(rect.x, 6)
    expect(sprite!.y).toBeCloseTo(rect.y, 6)
    expect(sprite!.width).toBeCloseTo(rect.width, 6)
    expect(sprite!.height).toBeCloseTo(rect.height, 6)
    expect(CONTACT_SHADOW_ALPHA).toBe(0.85)
    expect(sprite!.alpha).toBe(0.85)
  })

  it('P205-01: 実効ピーク影 alpha の算術メモ — 中心ストップ 0.95 × CONTACT_SHADOW_ALPHA 0.85 ≈ 0.8075', () => {
    // これは実効ピークの算術を示すドキュメントであり、値の固定そのものは
    // 中心ストップ側を plates.test.ts の P79-31 (グラデーション停止点の実測)、
    // CONTACT_SHADOW_ALPHA 側を B79-10 がそれぞれ担う (Issue #205)。
    expect(0.95 * CONTACT_SHADOW_ALPHA).toBeCloseTo(0.8075, 10)
  })

  it('B79-11 (DT-2 行4): 接地影はキャッシュされ、2回目は同一インスタンスを返す', () => {
    const plate = makePlate()
    const first = plate.getShadowSprite()
    expect(first).not.toBeNull()
    expect(plate.getShadowSprite()).toBe(first)
  })

  // ------------------------------------------------------------------
  // DT-3 厚い底ガラス
  // ------------------------------------------------------------------

  it('B79-12 (DT-3 行1): beaker テクスチャが無ければ底ガラスは null', () => {
    texState.beaker = null
    const plate = makePlate()
    expect(plate.getBaseGlassSprite()).toBeNull()
  })

  it('B79-13 (DT-3 行2): 底ガラステクスチャが生成できなければ底ガラスは null', () => {
    texState.baseGlass = null
    const plate = makePlate()
    expect(plate.getBaseGlassSprite()).toBeNull()
  })

  it('B79-14 (DT-3 行3): 底ガラス帯の幾何 — x=plateX、width=plateWidth、y=plateY+0.883×plateHeight、height=0.117×plateHeight', () => {
    const plate = makePlate()
    const sprite = plate.getBaseGlassSprite()
    expect(sprite).not.toBeNull()
    const back = plate.getBackSprite()!
    expect(sprite!.x).toBeCloseTo(back.x, 6)
    expect(sprite!.width).toBeCloseTo(back.width, 6)
    expect(sprite!.y).toBeCloseTo(back.y + 0.883 * back.height, 6)
    expect(sprite!.height).toBeCloseTo(0.117 * back.height, 6)
  })

  it('B79-15 (DT-3 行4): 底ガラスはキャッシュされ、2回目は同一インスタンスを返す', () => {
    const plate = makePlate()
    const first = plate.getBaseGlassSprite()
    expect(first).not.toBeNull()
    expect(plate.getBaseGlassSprite()).toBe(first)
  })

  // ------------------------------------------------------------------
  // PlayerBoard 統合
  // ------------------------------------------------------------------

  it('B79-16: 積層順 — PlayerBoard の子順序は 接地影 → 屈折 → 屈折マスク → plateBack → plateMask → 底ガラス の相対順', () => {
    const pb = makeBoard()
    pb.initWithState(createInitialGameState())
    pb.setBackdropContext(CTX)
    const plate = plateOf(pb)
    const order = [
      plate.getShadowSprite()!,
      plate.getRefractionSprite()!,
      plate.getRefractionMask()!,
      plate.getBackSprite()!,
      plate.getBackMask()!,
      plate.getBaseGlassSprite()!,
    ]
    for (const child of order) expect(child).not.toBeNull()
    const indices = order.map(child => pb.getChildIndex(child))
    for (let i = 1; i < indices.length; i++) {
      expect(indices[i]).toBeGreaterThan(indices[i - 1])
    }
  })

  it('B79-17: PlayerBoard.setBackdropContext を2回呼んでも子の総数は増えない (装着は1回だけ)', () => {
    const pb = makeBoard()
    pb.initWithState(createInitialGameState())
    pb.setBackdropContext(CTX)
    const countAfterFirst = pb.children.length
    expect(plateOf(pb).getRefractionSprite()).not.toBeNull()
    pb.setBackdropContext({ ...CTX, boardViewX: CTX.boardViewX + 10 })
    expect(pb.children.length).toBe(countAfterFirst)
    // 配置は2回目の context で更新される。
    const placement = refractionSpritePlacement({
      boardViewX: CTX.boardViewX + 10,
      boardViewY: CTX.boardViewY,
      viewW: CTX.viewW,
      viewH: CTX.viewH,
      envWidth: 1024,
      envHeight: 1024,
    })
    expect(plateOf(pb).getRefractionSprite()!.x).toBeCloseTo(placement.x, 10)
  })

  it('B79-18: 初期化前 (plate が null) の setBackdropContext は例外なく no-op', () => {
    const pb = makeBoard()
    expect(() => pb.setBackdropContext(CTX)).not.toThrow()
    expect(pb.children.length).toBe(0)
  })

  it('B79-19: 再初期化後は refractionAttached がリセットされ、屈折を再装着できる', () => {
    const pb = makeBoard()
    pb.initWithState(createInitialGameState())
    pb.setBackdropContext(CTX)
    const first = plateOf(pb).getRefractionSprite()!
    expect(pb.children).toContain(first)

    pb.initWithState(createInitialGameState())
    pb.setBackdropContext(CTX)
    const second = plateOf(pb).getRefractionSprite()!
    expect(second).not.toBe(first)
    expect(pb.children).toContain(second)
    expect(pb.children).not.toContain(first)
  })

  it('B79-20: destroy は冪等で (2回呼んでも例外なし)、共有テクスチャを壊さない', () => {
    const plate = makePlate()
    plate.setBackdropContext(CTX)
    plate.getShadowSprite()
    plate.getBaseGlassSprite()
    expect(() => {
      plate.destroy()
      plate.destroy()
    }).not.toThrow()
    expect(texState.beaker!.destroyed).toBe(false)
    expect(texState.refractedLandscape!.destroyed).toBe(false)
    expect(texState.shadow!.destroyed).toBe(false)
    expect(texState.baseGlass!.destroyed).toBe(false)
  })

  it('B79-21 / T111-F3: VersusScene.initWithStates 後、両盤面に屈折が装着され (テクスチャは両盤面とも横長センチネル)、sprite の x が P1/P2 で 336 異なる', () => {
    const scene = new VersusScene({})
    disposables.push({
      destroy: () => {
        if (!scene.destroyed) scene.destroy()
      },
    })
    scene.initWithStates(createInitialGameState(), createInitialGameState())
    const s1 = plateOf(scene.p1).getRefractionSprite()
    const s2 = plateOf(scene.p2).getRefractionSprite()
    expect(s1).not.toBeNull()
    expect(s2).not.toBeNull()
    // 対戦は常時横長ビューのため、両盤面とも横長 variant を使う。
    expect(s1!.texture).toBe(texState.refractedLandscape)
    expect(s2!.texture).toBe(texState.refractedLandscape)
    expect(scene.p1.children).toContain(s1)
    expect(scene.p2.children).toContain(s2)
    expect(Math.abs(s2!.x - s1!.x)).toBeCloseTo(336, 6)
    expect(s2!.y).toBeCloseTo(s1!.y, 10)
  })

  it('B79-22: GameScene 互換 initWithState で盤面が配置され、屈折が装着される (現行挙動の固定)', () => {
    const stage = new Container()
    const app = {
      stage,
      screen: { width: 800, height: 650 },
      ticker: { add: vi.fn() },
    } as unknown as Application
    const scene = new GameScene(app)
    disposables.push({
      destroy: () => {
        if (!scene.board.destroyed) scene.board.destroy()
      },
    })
    scene.initWithState(createInitialGameState())
    // 旧互換モード: 横中央寄せ (280) + 縦下端アンカー (≈103.7959)。
    expect(scene.board.x).toBe(280)
    expect(scene.board.y).toBeCloseTo(103.7959, 4)
    const sprite = plateOf(scene.board).getRefractionSprite()
    expect(sprite).not.toBeNull()
    expect(sprite!.texture).toBe(texState.refractedLandscape)
    expect(scene.board.children).toContain(sprite)
    const placement = refractionSpritePlacement({
      boardViewX: 280,
      boardViewY: scene.board.y,
      viewW: 800,
      viewH: 650,
      envWidth: 1024,
      envHeight: 1024,
    })
    expect(sprite!.x).toBeCloseTo(placement.x, 6)
    expect(sprite!.y).toBeCloseTo(placement.y, 6)
  })

  // ------------------------------------------------------------------
  // コースティクス overlay (Issue #104)
  //
  // CAUSTICS_* 定数は BeakerPlate のモジュール private のため、値は
  // TilingSprite の観測可能なプロパティ (tileScale / tilePosition /
  // alpha / blendMode) 経由でのみ固定する。update() は dt を 50ms に
  // クランプするため、ステップは必ず 50ms 以下で刻む。
  // ------------------------------------------------------------------

  it('C104-01: コースティクステクスチャがあれば overlay は TilingSprite、無ければ null', () => {
    const plate = makePlate()
    const overlay = plate.getCausticsOverlay()
    expect(overlay).not.toBeNull()
    expect(overlay).toBeInstanceOf(TilingSprite)

    texState.caustics = null
    const bare = makePlate()
    expect(bare.getCausticsOverlay()).toBeNull()
  })

  it('C104-02: overlay の幾何と合成 — 盤面 240×480、tileScale 0.55、blendMode add', () => {
    const overlay = makePlate().getCausticsOverlay()!
    expect(overlay.width).toBe(BOARD_W)
    expect(overlay.height).toBe(BOARD_H)
    expect(overlay.tileScale.x).toBeCloseTo(0.55, 10)
    expect(overlay.tileScale.y).toBeCloseTo(0.55, 10)
    expect(overlay.blendMode).toBe('add')
  })

  it('C104-03: alpha は初期 0.11、呼吸で [0.08, 0.14] の範囲内、1 秒後は 0.11 + 0.03・sin(0.45)', () => {
    const plate = makePlate()
    const overlay = plate.getCausticsOverlay()!
    expect(overlay.alpha).toBeCloseTo(0.11, 10)
    for (let i = 0; i < 20; i++) {
      plate.update(50)
      expect(overlay.alpha).toBeGreaterThanOrEqual(0.08)
      expect(overlay.alpha).toBeLessThanOrEqual(0.14)
    }
    // 20 × 50ms = 1 秒経過: alpha = 0.11 + 0.03・sin(1.0 × 0.45) ≈ 0.1231。
    expect(overlay.alpha).toBeCloseTo(0.11 + 0.03 * Math.sin(0.45), 6)
  })

  it('C104-04: 流れ — update(50) 1 回で tilePosition は (+0.16, −0.085)、1 秒で (+3.2, −1.7)', () => {
    const plate = makePlate()
    const overlay = plate.getCausticsOverlay()!
    plate.update(50)
    expect(overlay.tilePosition.x).toBeCloseTo(0.16, 6)
    expect(overlay.tilePosition.y).toBeCloseTo(-0.085, 6)
    for (let i = 0; i < 19; i++) plate.update(50)
    expect(overlay.tilePosition.x).toBeCloseTo(3.2, 6)
    expect(overlay.tilePosition.y).toBeCloseTo(-1.7, 6)
  })

  it('C104-05: ガード — update(0 / 負 / NaN / Infinity) は tilePosition と alpha を変えず、overlay 無しでも例外なし', () => {
    const plate = makePlate()
    const overlay = plate.getCausticsOverlay()!
    plate.update(50)
    const x = overlay.tilePosition.x
    const y = overlay.tilePosition.y
    const alpha = overlay.alpha
    for (const bad of [0, -16, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => plate.update(bad)).not.toThrow()
      expect(overlay.tilePosition.x).toBe(x)
      expect(overlay.tilePosition.y).toBe(y)
      expect(overlay.alpha).toBe(alpha)
    }

    texState.caustics = null
    const bare = makePlate()
    expect(bare.getCausticsOverlay()).toBeNull()
    expect(() => bare.update(16)).not.toThrow()
  })

  it('C104-06: destroy は冪等で (2回呼んでも例外なし)、共有コースティクステクスチャを壊さない (B79-20 と同じ)', () => {
    const plate = makePlate()
    expect(plate.getCausticsOverlay()).not.toBeNull()
    expect(() => {
      plate.destroy()
      plate.destroy()
    }).not.toThrow()
    expect(texState.caustics!.destroyed).toBe(false)
  })
})

/**
 * ビーカー存在のスモークピン (Issue #269)。
 *
 * 今回の症状は「テクスチャ読み込みが (無言で) 失敗し、盤面に
 * ビーカー背面スプライトが付かない」形で現れた。読み込み済みの
 * 状態では背面スプライトが必ず表示ツリーに入ることと、逆に
 * ビーカーテクスチャだけ null の場合は (現行仕様として) スプライトが
 * 付かないことを対で固定し、症状の形そのものをテストに残す。
 * ハーネスは上の BeakerPlate.test.ts と同じ texState モックを使う。
 *
 * 注意: T269-C1〜C3 は特性化テスト (characterization test) であり、
 * 回帰ガードではない。いずれも PR #277 以前のコードでもパスする
 * (症状はプレート読み込み側の無言の失敗で発生したもので、盤面側の
 * 挙動自体は変わっていない)。ここでの役割は「症状の形」を固定して
 * 将来の読者に残すことであり、再発防止の担保は読み込み側の
 * リトライ + warn (plates.test.ts の T269-B1/B2 等) が担う。
 */
describe('ビーカー存在のスモーク (Issue #269)', () => {
  const disposables: { destroy: () => void }[] = []

  beforeEach(() => {
    texState.beaker = makeTexture(504, 1064)
    texState.caustics = makeTexture(768, 768)
    texState.feather = makeTexture(256, 512)
    texState.refractedPortrait = makeTexture(512, 1024)
    texState.refractedLandscape = makeTexture(1024, 1024)
    texState.waterMask = makeTexture(256, 512)
    texState.shadow = makeTexture(256, 64)
    texState.baseGlass = makeTexture(1, 256)
  })

  afterEach(() => {
    for (const d of disposables.splice(0)) {
      try {
        d.destroy()
      } catch {
        // 破棄済みでも後片付けは続ける。
      }
    }
  })

  function makeBoard(): PlayerBoard {
    const pb = new PlayerBoard({}, null, { rng: () => 0 })
    disposables.push({
      destroy: () => {
        if (!pb.destroyed) pb.destroy()
      },
    })
    return pb
  }

  it('T269-C1: テクスチャ読み込み済みでは BeakerPlate の背面スプライトが存在し、テクスチャは beaker そのもの', () => {
    const plate = new BeakerPlate(BOARD_W, BOARD_H)
    disposables.push(plate)
    const back = plate.getBackSprite()
    expect(back).not.toBeNull()
    expect(back!.texture).toBe(texState.beaker)
    // フェザーマスクも対で生成される (back への装着は呼び出し側の
    // 責務のため、装着の固定は T269-C2 側で行う)。
    expect(plate.getBackMask()).not.toBeNull()
  })

  it('T269-C2: テクスチャ読み込み済みでシングル盤面 (PlayerBoard) を構築すると、ビーカー背面スプライトが表示ツリーに含まれる', () => {
    const pb = makeBoard()
    pb.initWithState(createInitialGameState())
    const plate = plateOf(pb)
    const back = plate.getBackSprite()
    expect(back).not.toBeNull()
    expect(back!.texture).toBe(texState.beaker)
    // 表示ツリー (PlayerBoard の子) に実際に入っていること。
    expect(pb.children).toContain(back)
    // フェザーマスクも子に入り、back.mask として装着される。
    const mask = plate.getBackMask()
    expect(mask).not.toBeNull()
    expect(pb.children).toContain(mask)
    expect(back!.mask).toBe(mask)
  })

  it('T269-C3: ビーカーテクスチャだけ null の場合は (現行仕様) 背面スプライトが付かず、表示ツリーにも入らない — 今回の症状の形', () => {
    texState.beaker = null
    const plate = new BeakerPlate(BOARD_W, BOARD_H)
    disposables.push(plate)
    expect(plate.getBackSprite()).toBeNull()
    expect(plate.getBackMask()).toBeNull()
    // プレート変形が無いため、派生スプライト (接地影 / 底ガラス) も付かない。
    expect(plate.getShadowSprite()).toBeNull()
    expect(plate.getBaseGlassSprite()).toBeNull()

    const pb = makeBoard()
    pb.initWithState(createInitialGameState())
    const boardPlate = plateOf(pb)
    expect(boardPlate.getBackSprite()).toBeNull()
    // 盤面自体はプレート無しでも構築できる (フォールバック契約) が、
    // ビーカー背面に相当する子はツリーのどこにも存在しない。
    expect(pb.children.length).toBeGreaterThan(0)
    expect(
      pb.children.some(
        child => (child as { texture?: Texture }).texture === texState.beaker
      )
    ).toBe(false)
  })
})
