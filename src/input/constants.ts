/**
 * 入力系の定数 (Issue #20)。
 *
 * 物理パラメータと密結合させず、入力解釈側の調整値はここに集約する。
 */

/**
 * ↓ キー / 下スワイプで fallingBlock.velocity に加算する加速量 [row/s]。
 *
 * `UnderwaterPhysics.MAX_VELOCITY` で終端速度クランプがかかるため、
 * 過大な値を与えても発散はしないが、体感の応答性を見て調整する。
 */
export const DROP_BOOST_VELOCITY = 8.0

/**
 * fast-fall ラッチ中の落下速度の下限 [row/s] (Issue #84)。
 *
 * tryDrop でラッチが立つと、着地 (または次のスポーン) まで毎フレームの
 * 物理ステップ前に velocity がこの値を下回らないよう引き上げられる。
 * 一発ブーストだけでは水中抗力 (WATER_DRAG) で速度が終端速度 (約 7.5)
 * へすぐ減衰し体感が鈍かったため、ラッチ式に作り替えた。
 *
 * 値は水中物理の終端速度上限 `MAX_VELOCITY` (12.0) と同値で、物理側の
 * クランプを超えることはない。実測 (空盤面 5×10、スポーン→着地、
 * 16ms ステップ模擬): 旧 tryDrop 1 回の落下時間 1424ms に対し
 * ラッチ併用で 944ms (約 34% 短縮)。
 */
export const FAST_FALL_VELOCITY = 12.0
