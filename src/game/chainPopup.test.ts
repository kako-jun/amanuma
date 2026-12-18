/**
 * 連鎖ポップアップの純粋ロジックのテスト (Issue #44)。
 *
 * 仕様 (Issue #44 + 計画コメント) から独立に書く:
 * - ポップアップは 2 連鎖以上でのみ出る (1 連鎖では決して出ない)。
 * - 時間軸はトリガーから: 出現 ≈180ms (スケール ≈0.6 から膨らみ、
 *   1.0 を overshoot して 1.0 へ落ち着く)、600ms まで完全表示、
 *   その後 300ms でフェードアウト (合計 ≈900ms)、フェード中は
 *   少し上昇する。前後では alpha 0 / 不可視。
 * - 動きはイージングされ、直線補間ではない。
 * - 表示中の再トリガー (より高い段) は表示段を差し替え、時間軸を
 *   最初からやり直し、ピークスケールは段が高いほど大きいが頭打ち。
 * - ポーズは蓄積時間だけの純粋関数 (同じ入力 → 同じポーズ、状態を
 *   書き換えない)。
 * - フィット: 内容幅が「盤面幅 − 16px」を超えるときだけ、ちょうど
 *   収まるよう縮小する。通常の内容 (1〜2 桁相当の幅) は縮小しない。
 *
 * 数値は仕様の値 (180 / 600 / 900 / 0.6 など) を直接使う。
 */
import { describe, expect, it } from 'vitest'
import {
  CHAIN_POPUP_LABEL,
  chainPopupFitScale,
  chainPopupPeakScale,
  chainPopupPose,
  chainPopupRowLayout,
  createChainPopupState,
  triggerChainPopup,
  type ChainPopupState,
} from './chainPopup'

/** トリガー済み状態を作る (既定: 2 連鎖を t=1000 に発火)。 */
function triggered(level = 2, atMs = 1000): ChainPopupState {
  const state = createChainPopupState()
  triggerChainPopup(state, level, atMs)
  return state
}

/** 出現区間を 1ms 刻みで走査した最大スケール。 */
function sampledPeakScale(level: number): number {
  const state = triggered(level, 0)
  let max = 0
  for (let t = 0; t <= 180; t += 1) {
    max = Math.max(max, chainPopupPose(state, t).scale)
  }
  return max
}

describe('トリガー条件 (Issue #44: 2 連鎖以上でのみ出す)', () => {
  it('CP-01: 未トリガーではどの時刻でも不可視・alpha 0', () => {
    const state = createChainPopupState()
    for (const t of [0, 1, 500, 100_000]) {
      const pose = chainPopupPose(state, t)
      expect(pose.visible).toBe(false)
      expect(pose.alpha).toBe(0)
    }
  })

  it('CP-02: 1 連鎖のトリガーは発火しない (その後の全時刻で不可視)', () => {
    const state = createChainPopupState()
    triggerChainPopup(state, 1, 1000)
    expect(state.chainLevel).toBe(0)
    expect(state.triggeredAtMs).toBeNull()
    for (const t of [1000, 1100, 1500, 1900, 5000]) {
      const pose = chainPopupPose(state, t)
      expect(pose.visible).toBe(false)
      expect(pose.alpha).toBe(0)
    }
  })

  it('CP-03: 0・負値・非有限の段も発火しない', () => {
    for (const level of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const state = createChainPopupState()
      triggerChainPopup(state, level, 1000)
      expect(state.triggeredAtMs).toBeNull()
      expect(chainPopupPose(state, 1000).visible).toBe(false)
    }
  })

  it('CP-04: 表示中の 1 連鎖トリガーは表示中のポップアップを消さない', () => {
    const state = triggered(2, 1000)
    triggerChainPopup(state, 1, 1200)
    expect(state.chainLevel).toBe(2)
    expect(state.triggeredAtMs).toBe(1000)
    expect(chainPopupPose(state, 1200).visible).toBe(true)
  })

  it('CP-05: 2 連鎖ちょうどで発火する (境界)', () => {
    const state = triggered(2, 1000)
    expect(state.chainLevel).toBe(2)
    expect(state.triggeredAtMs).toBe(1000)
    expect(chainPopupPose(state, 1000).visible).toBe(true)
  })
})

describe('時間軸 (Issue #44: 出現 180ms / 保持 600ms / フェード 300ms)', () => {
  it('CP-10: トリガー直後はスケール ≈0.6・alpha 0 で現れる (フェードインの始点)', () => {
    // レビュー修正 (SHOULD-2): 出現は alpha 0→1 のフェードインを伴う
    // ため、経過 0 の alpha は 1 ではなく 0 が正しい仕様になった。
    const pose = chainPopupPose(triggered(2, 1000), 1000)
    expect(pose.visible).toBe(true)
    expect(pose.alpha).toBe(0)
    expect(pose.scale).toBeCloseTo(0.6, 10)
    expect(pose.risePx).toBe(0)
  })

  it('CP-17: フェードインは頭 90ms で alpha 0→1 (easeOutSine) に達し、以後は 1 のまま', () => {
    const state = triggered(2, 0)
    // 45ms = フェードインの半分: easeOutSine(0.5) = sin(π/4) ≈ 0.7071。
    expect(chainPopupPose(state, 45).alpha).toBeCloseTo(Math.SQRT1_2, 10)
    // 単調増加。
    const alphas = [0, 15, 30, 45, 60, 75, 90].map(
      t => chainPopupPose(state, t).alpha
    )
    for (let i = 1; i < alphas.length; i++) {
      expect(alphas[i]).toBeGreaterThan(alphas[i - 1])
    }
    // 90ms で 1 に達し、出現区間の残りと保持区間では 1 のまま。
    expect(chainPopupPose(state, 90).alpha).toBe(1)
    expect(chainPopupPose(state, 120).alpha).toBe(1)
    expect(chainPopupPose(state, 179).alpha).toBe(1)
  })

  it('CP-11: 出現区間でスケールは 1.0 を overshoot してから 1.0 へ落ち着く', () => {
    const peak = sampledPeakScale(2)
    expect(peak).toBeGreaterThan(1.0)
    // 180ms ちょうどでは落ち着き先の 1.0 に一致する。
    const settled = chainPopupPose(triggered(2, 0), 180)
    expect(settled.scale).toBeCloseTo(1, 10)
    expect(settled.alpha).toBe(1)
  })

  it('CP-12: 保持区間 (180〜600ms) はスケール 1 / alpha 1 / 上昇 0 で静止する', () => {
    const state = triggered(2, 0)
    for (const t of [180, 300, 450, 599]) {
      const pose = chainPopupPose(state, t)
      expect(pose.visible).toBe(true)
      expect(pose.alpha).toBe(1)
      expect(pose.scale).toBe(1)
      expect(pose.risePx).toBe(0)
    }
  })

  it('CP-13: フェード区間 (600〜900ms) は alpha が単調に減り、上へ漂い、末尾で消える', () => {
    const state = triggered(2, 0)
    const samples = [600, 675, 750, 825, 899].map(t => chainPopupPose(state, t))
    for (const pose of samples) expect(pose.visible).toBe(true)
    // alpha は 1 から 0 へ単調減少 (区間内は両端の内側)。
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i].alpha).toBeLessThan(samples[i - 1].alpha)
    }
    expect(samples[0].alpha).toBe(1)
    expect(samples[samples.length - 1].alpha).toBeGreaterThan(0)
    expect(samples[samples.length - 1].alpha).toBeLessThan(0.1)
    // 上昇は単調 (risePx は負方向へ進む)、量は控えめ (数 px〜10px 級)。
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i].risePx).toBeLessThanOrEqual(samples[i - 1].risePx)
    }
    expect(samples[0].risePx).toBe(0)
    expect(samples[samples.length - 1].risePx).toBeLessThan(-5)
    expect(samples[samples.length - 1].risePx).toBeGreaterThanOrEqual(-10)
  })

  it('CP-14: 合計 900ms で不可視に戻り、それ以降も alpha 0 のまま', () => {
    const state = triggered(2, 0)
    for (const t of [900, 901, 2000, 1_000_000]) {
      const pose = chainPopupPose(state, t)
      expect(pose.visible).toBe(false)
      expect(pose.alpha).toBe(0)
    }
  })

  it('CP-15: 出現のスケールは直線補間ではない (中間点が線形値を上回る)', () => {
    const state = triggered(2, 0)
    // 出現の 1/4 地点 (45ms)。0.6 → ピークへの直線補間と比較する。
    const pose = chainPopupPose(state, 45)
    const linear = 0.6 + (chainPopupPeakScale(2) - 0.6) * 0.25
    expect(pose.scale).not.toBeCloseTo(linear, 2)
    expect(pose.scale).toBeGreaterThan(linear)
    expect(pose.scale).toBeGreaterThan(0.6)
    expect(pose.scale).toBeLessThan(chainPopupPeakScale(2))
  })

  it('CP-16: フェードの alpha は直線補間ではない (1/4 地点で線形より残る)', () => {
    const state = triggered(2, 0)
    // フェード開始 (600ms) から 1/4 (675ms): 直線なら alpha 0.75。
    const pose = chainPopupPose(state, 675)
    expect(pose.alpha).not.toBeCloseTo(0.75, 2)
    expect(pose.alpha).toBeGreaterThan(0.75)
    expect(pose.alpha).toBeLessThan(1)
    // 上昇量も直線 (この時点で -2.5px) とは一致しない。
    expect(pose.risePx).not.toBeCloseTo(-2.5, 1)
  })
})

describe('再トリガーとピークスケール (Issue #44)', () => {
  it('CP-20: ピークスケールは段が高いほど大きい', () => {
    expect(sampledPeakScale(3)).toBeGreaterThan(sampledPeakScale(2))
    expect(sampledPeakScale(4)).toBeGreaterThan(sampledPeakScale(3))
    expect(chainPopupPeakScale(3)).toBeGreaterThan(chainPopupPeakScale(2))
  })

  it('CP-24: ピークスケールのリテラル値 (基礎 0.12 + 段ごと 0.05、上限 +0.20)', () => {
    // 導出: 1 + 0.12 + min(0.05 × (段 − 2), 0.20)。
    expect(chainPopupPeakScale(2)).toBeCloseTo(1.12, 10)
    expect(chainPopupPeakScale(3)).toBeCloseTo(1.17, 10)
    expect(chainPopupPeakScale(4)).toBeCloseTo(1.22, 10)
    expect(chainPopupPeakScale(6)).toBeCloseTo(1.32, 10)
    expect(chainPopupPeakScale(7)).toBeCloseTo(1.32, 10)
    expect(chainPopupPeakScale(100)).toBeCloseTo(1.32, 10)
  })

  it('CP-21: ピークスケールの伸びは頭打ちになる (非常な高段でも爆発しない)', () => {
    const huge = chainPopupPeakScale(1000)
    expect(Number.isFinite(huge)).toBe(true)
    // 上限へ達した後の段ではそれ以上伸びない。
    expect(chainPopupPeakScale(100)).toBe(chainPopupPeakScale(20))
    expect(huge).toBe(chainPopupPeakScale(20))
    // 頭打ちでも盤面を覆うような大きさにはならない (1.5 未満)。
    expect(huge).toBeLessThan(1.5)
    expect(sampledPeakScale(50)).toBeLessThan(1.5)
  })

  it('CP-22: 表示中の再トリガーは段を差し替え、時間軸を最初からやり直す', () => {
    const state = triggered(2, 0)
    // 保持区間まで進めた後に 3 連鎖で再トリガーする。
    expect(chainPopupPose(state, 500).scale).toBe(1)
    triggerChainPopup(state, 3, 500)
    expect(state.chainLevel).toBe(3)
    expect(state.triggeredAtMs).toBe(500)
    // 再トリガー直後は出現開始のポーズに戻る。
    const restarted = chainPopupPose(state, 500)
    expect(restarted.visible).toBe(true)
    expect(restarted.scale).toBeCloseTo(0.6, 10)
    // 新しい時間軸の全長 (900ms) は再トリガー時刻から数える。
    expect(chainPopupPose(state, 500 + 899).visible).toBe(true)
    expect(chainPopupPose(state, 500 + 900).visible).toBe(false)
  })

  it('CP-23: 再トリガー後のピークは、差し替え前の段のピークより大きい', () => {
    const state = triggered(2, 0)
    triggerChainPopup(state, 5, 500)
    let max = 0
    for (let t = 500; t <= 500 + 180; t += 1) {
      max = Math.max(max, chainPopupPose(state, t).scale)
    }
    expect(max).toBeGreaterThan(sampledPeakScale(2))
    expect(max).toBeCloseTo(chainPopupPeakScale(5), 6)
  })
})

describe('純粋性 (Issue #44: ポーズは蓄積時間だけの関数)', () => {
  it('CP-30: 同じ状態・同じ時刻では、間に別の時刻を挟んでも同じポーズを返す', () => {
    const state = triggered(3, 1000)
    const first = chainPopupPose(state, 1450)
    // 別の時刻の評価を挟む (隠れ状態のドリフトがあれば結果が変わる)。
    chainPopupPose(state, 1000)
    chainPopupPose(state, 1899)
    chainPopupPose(state, 5000)
    const second = chainPopupPose(state, 1450)
    expect(second).toEqual(first)
  })

  it('CP-31: ポーズ評価は状態を書き換えない', () => {
    const state = triggered(4, 250)
    const snapshot = JSON.stringify(state)
    for (const t of [250, 300, 430, 850, 1150, 9999]) {
      chainPopupPose(state, t)
    }
    expect(JSON.stringify(state)).toBe(snapshot)
  })

  it('CP-32: 独立に作った同一内容の状態は全時刻で同一ポーズになる', () => {
    const a = triggered(3, 700)
    const b = triggered(3, 700)
    for (let t = 700; t <= 1700; t += 37) {
      expect(chainPopupPose(a, t)).toEqual(chainPopupPose(b, t))
    }
  })

  it('CP-33: 非有限の時刻では例外なく不可視を返す', () => {
    const state = triggered(2, 0)
    for (const t of [Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => chainPopupPose(state, t)).not.toThrow()
      expect(chainPopupPose(state, t).visible).toBe(false)
      expect(chainPopupPose(state, t).alpha).toBe(0)
    }
  })

  it('CP-34: トリガーより前の時刻 (負の経過) では不可視を返す', () => {
    const state = triggered(2, 1000)
    for (const t of [0, 500, 999]) {
      const pose = chainPopupPose(state, t)
      expect(pose.visible).toBe(false)
      expect(pose.alpha).toBe(0)
    }
  })
})

describe('盤面フィット (Issue #44: 盤面幅 − 16px へ収める)', () => {
  it('CP-40: 収まる内容は等倍 (1) のまま', () => {
    // 盤面幅 240 → 許容 224。通常連鎖の内容幅 (1〜2 桁級) は収まる。
    expect(chainPopupFitScale(100, 240)).toBe(1)
    expect(chainPopupFitScale(190, 240)).toBe(1)
    expect(chainPopupFitScale(224, 240)).toBe(1)
  })

  it('CP-41: 超えた内容は scale < 1 になり、ちょうど許容幅へ収まる', () => {
    for (const width of [225, 300, 448, 1000]) {
      const scale = chainPopupFitScale(width, 240)
      expect(scale).toBeLessThan(1)
      expect(scale).toBeGreaterThan(0)
      expect(width * scale).toBeCloseTo(224, 10)
    }
    expect(chainPopupFitScale(448, 240)).toBeCloseTo(0.5, 10)
  })

  it('CP-42: マージンは盤面幅に対して両側合計 16px (盤面幅が変われば許容も変わる)', () => {
    expect(chainPopupFitScale(500, 480)).toBeCloseTo(464 / 500, 10)
    expect(chainPopupFitScale(464, 480)).toBe(1)
    expect(chainPopupFitScale(120, 120)).toBeCloseTo(104 / 120, 10)
  })

  it('CP-44: 行レイアウト: 内容は行中心へ中央寄せされ、ラベルはグリフの右 + gap', () => {
    // 2 桁グリフ ≈90.5px + gap 10px + JA ラベル ≈80px = 180.5px。
    const layout = chainPopupRowLayout(90.5, 80, 240)
    expect(layout.contentWidthPx).toBeCloseTo(180.5, 10)
    expect(layout.fitScale).toBe(1)
    expect(layout.glyphXPx).toBeCloseTo(-90.25, 10)
    expect(layout.labelXPx).toBeCloseTo(-90.25 + 90.5 + 10, 10)
  })

  it('CP-45: 行レイアウト: 盤面幅を超える内容は fitScale で縮小し、左端は内容幅から導かれる', () => {
    const layout = chainPopupRowLayout(300, 100, 240)
    expect(layout.contentWidthPx).toBe(410)
    expect(layout.fitScale).toBeCloseTo(224 / 410, 10)
    expect(layout.glyphXPx).toBe(-205)
    expect(layout.labelXPx).toBe(-205 + 300 + 10)
    // 縮小後の実効幅はちょうど許容幅 224 に一致する。
    expect(layout.contentWidthPx * layout.fitScale).toBeCloseTo(224, 10)
  })

  it('CP-46: 行レイアウト: 計測不能な幅は 0 として扱い、例外を投げない', () => {
    const layout = chainPopupRowLayout(Number.NaN, -5, 240)
    expect(layout.contentWidthPx).toBe(10) // gap のみ。
    expect(layout.fitScale).toBe(1)
    expect(layout.glyphXPx).toBe(-5)
    expect(layout.labelXPx).toBe(5)
  })

  it('CP-43: 計測不能な幅 (0・負・非有限) は等倍に倒し、例外を投げない', () => {
    for (const [content, board] of [
      [0, 240],
      [-10, 240],
      [Number.NaN, 240],
      [100, 0],
      [100, -240],
      [100, Number.NaN],
    ] as const) {
      expect(() => chainPopupFitScale(content, board)).not.toThrow()
      expect(chainPopupFitScale(content, board)).toBe(1)
    }
  })
})

describe('ラベル定数 (Issue #315: 英語固定)', () => {
  it('QA315-01: CHAIN_POPUP_LABEL は "CHAIN" そのもの (言語に依らない定数として固定)', () => {
    expect(CHAIN_POPUP_LABEL).toBe('CHAIN')
  })
})
