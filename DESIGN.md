# DESIGN.md — amanuma (Puyo-Style Puzzle Game)

## 1. Visual Theme

A PixiJS-based web puzzle game in the Puyo Puyo tradition, set in a beaker of water in a night-time laboratory / aquarium room. The visual design adopted in the visual-upgrade adoption (v1–v4, finalised as v4) rests on one division of labour:

- **Photorealistic plates carry the texture.** The environment, the beaker, the water and the caustic light are AI-generated photographic images (`src/assets/`), not vector shapes. Flat Graphics rectangles/gradients that read as obvious rectangular combinations for water and light are explicitly rejected.
- **Code draws only simple shapes and motion on top of the plates.** Blocks and the water-surface line are simple geometry, animated p5.js-style: spring interpolation, sine drift, afterimages and organic easing — never linear tweens. Effect artwork that must read as a physical material (glass cracks, gas glow, bubbles, splash droplets) is generated photographic artwork shown as sprites, not vector geometry (Issue #82, see "Effect Artwork" below).
- **The background is never pitch black.** Behind and around the beaker there is always a visible environment with ambience and depth (glowing tank, shelves of bottles, a rainy window, a wet stone table).

Violet and cyan remain the accent colours of the HTML shell, and the deep-navy grade of the plates is matched to them. The in-game score display is the exception: it is a Nixie-tube desk display in glowing orange generated artwork (Issue #109, see "Nixie Score Display" below). The interface balances a polished game feel with functional touch controls for mobile play. The HTML UI layer is styled with vanilla CSS.

## 2. Color Palette

### UI Colors

| Token | Value | Usage |
|---|---|---|
| `bg` | `#0f0f1a` | Dark navy — page background and the colour grade the plates are matched to (in-canvas, the environment plate covers the stage; see §4) |
| `primary` | `#7c3aed` | Violet — primary accent, borders, glow |
| `secondary` | `#06b6d4` | Cyan — secondary accent, highlights |
| `text-primary` | `#ffffff` | Headings, scores |
| `text-secondary` | `rgba(255,255,255,0.7)` | Labels, descriptions |
| `p1-color` | `#10b981` | Player 1 indicator (green) |
| `p2-color` | `#f59e0b` | Player 2 indicator (amber) |

### Block Colors

| Name | Value |
|---|---|
| Rose | `#ff6b9d` |
| Coral | `#ffa06b` |
| Gold | `#ffd93d` |
| Mint | `#6bffb8` |
| Sky | `#6bb3ff` |
| Purple | `#a06bff` |
| Magenta | `#ff6bff` |

Block colors are chosen for maximum mutual distinguishability on the dark background. Each must remain identifiable at small sizes. Blocks are rendered as translucent coloured glass (see §4), so each colour must also stay identifiable when the water and caustics behind the block show through it.

#### Garbage Block Color (Issue #159)

| Name | Value | Usage |
|---|---|---|
| Garbage Gray | `#9aa0a6` | Garbage blocks (お邪魔ブロック) only — `GARBAGE_BLOCK_COLOR` in `src/constants/colors.ts` |

This gray is a deliberate, single exception to the per-number palette above: garbage blocks (values 1–6) are rendered in this gray regardless of their value, in the pending display above the water, after landing on the board, and in their clear-animation ghosts, so players can tell garbage from their own blocks at a glance. Normal player blocks always keep their per-number colours. The gray glass texture is generated through the same glass pipeline as normal blocks (see §4), and the embossed number stays readable — only the colour changes, never the number or the game rules.

## 3. Typography

| Role | Font | Size | Weight |
|---|---|---|---|
| Headings | `Inter` (Google Fonts) | 20–28px | 700 |
| Body / labels | `Inter` | 14–16px | 400 |
| Scores (fallback only) | `Inter` | 24px | 700 |
| Button labels | `Inter` | 14–16px | 600 |
| Title wordmark | `Inter` | 60px, letter-spacing 8 | 700 |
| Title menu (plain text) | `Inter` | 20px, letter-spacing 6 | 600 |

Inter is used throughout for its clean legibility at both large and small sizes, critical for mobile touch labels. The score display itself is not a font: its digits are generated-artwork sprites (Nixie tubes, Issue #109), and the Inter score row above is only the fallback used when a digit texture fails to load.

## 4. Component Stylings

### Photorealistic Plates (`src/assets/`, `src/scenes/effects/BeakerPlate.ts`)

| Asset | Content | Size |
|---|---|---|
| `env-room.jpg` | Night laboratory / aquarium room: glowing tank, shelves of bottles, violet ambient light, rainy window, wet stone table. Full-bleed behind every scene so the beaker always stands in the same "place" | 1280×853, ~130 KB |
| `beaker.jpg` | Front photograph of a water-filled glass beaker. Cropped to glass + slight margin, edges dissolved into the environment with a rectangular feather mask (Canvas-generated, no extra asset). Clean plate with no baked-in bubbles or droplets: the bubbles/droplet specks baked into the original generation were removed by an edit-regeneration in Issue #92 (same composition, framing, waterline and silhouette; verified against `BEAKER_INNER` and the silhouette profile) | 504×1064, ~77 KB |
| `caustics.jpg` | Seamlessly tileable caustics texture (light net on the water floor), generated from the source photo by `tools/make-caustics-seamless.py` (regenerate with that script rather than hand-editing the JPEG — but only from the original pre-#104 photo: first restore it from git history, e.g. `git show <pre-#104-commit>:src/assets/caustics.jpg`, then run the script on it; the committed asset is already seamless and the script refuses to re-process it without `--force`, since re-processing silently degrades it), `add`-blended at low alpha (≈0.11) over the board, drifting ≈3 px/s and breathing via sine | 768×768, ~120 KB |

- Alignment: `src/assets/plates.ts` records the measured inner-water rectangle of the beaker photo as `BEAKER_INNER` (left .128 / top .134 / right .900 / bottom .918). `BeakerPlate` scales/offsets the sprite so the board rectangle (5×10 cells, 240×480 px) coincides with the photo's water region — the photo's waterline is board y=0 and the inner walls are the board's left/right edges.
- Water translucency (Issue #77): the beaker is glass, so the water itself is slightly see-through. The same Canvas-generated feather mask lowers its alpha inside the water region only, to `WATER_MASK_ALPHA` (0.85, exported from `plates.ts`): the environment plate shows through the water at ≈15% while the water's blue and caustics stay dominant and submerged block numbers stay fully readable (blocks render in front of the photo, so they are unaffected). The transition at the waterline, inner walls and bottom is blurred over `WATER_MASK_EDGE_BLUR_PX` (8 mask px, smoothstep via `waterMaskAlphaFactor`) so no seam or step appears at the water's edge; the outer 12% rectangular feather is unchanged. The mask canvas is 256×512, matching the photo's aspect so mask pixels stay roughly square on screen. The same mask also applies to the title screen's hero beaker, where `TitleScene` scales it 1.08×/1.05× and centres it, so the lowered-alpha region only roughly coincides with the hero's actual water region; the effect there stays subtle, with no visible seam or offset (verified with before/after title-screen captures).
- Refraction (Issue #79): what is seen through the glass should look slightly blurred and shifted, like a lens. At load time `plates.ts` pre-renders a blurred copy of the environment plate (`REFRACTION_BLUR_PX` = 6 env px, Canvas `filter: blur`, no per-frame cost; environments without Canvas 2D `filter` support, e.g. Safari ≤17, get no refraction texture at all — a sharp unblurred copy would read as a doubled image, not refraction) and each board shows it as a refraction sprite behind the beaker photo, masked to the water region only (`waterRegionFactor`, same smoothstep edge as the water mask) and offset by `REFRACTION_OFFSET_X_PX` / `REFRACTION_OFFSET_Y_PX` (+3 / +2 view px, via the pure `refractionSpritePlacement` in `layout.ts`). The backdrop context (board origin in view coordinates + view size) is wired from `main.ts` `placeSingleBoard()` (single, landscape and portrait), `VersusScene.initWithStates` (both boards) and the legacy `GameScene` app mode; a board without context simply shows no refraction. Stacking result: sharp environment → blurred/shifted refraction (water region only) → beaker photo at water α0.85 → blocks. The waterline and readability are unchanged.
- Contact shadow (Issue #79): the beaker must sit on the ground, not float. A soft elliptical shadow (Canvas radial gradient, shared texture from `getContactShadowTexture`) is drawn behind everything in `PlayerBoard`, tinted deep indigo-violet `rgb(10,8,28)` — never pure black (§6/§7) — at `CONTACT_SHADOW_ALPHA` (0.5). Its rectangle comes from the pure `contactShadowRect` in `layout.ts`: centred on the plate's actual bottom edge (board bottom + `beakerPlateBottomOverflowPx`, the same bottom anchor as `BEAKER_BOTTOM_MARGIN_PX = 16`), width = plate width × `CONTACT_SHADOW_WIDTH_RATIO` (1.08), height `CONTACT_SHADOW_HEIGHT_PX` (32). It applies to single (landscape/portrait) and versus alike through the shared `PlayerBoard` path. The title screen's hero beaker does not use `BeakerPlate`/`PlayerBoard` and is out of scope.
- Thick base glass (Issue #79): the bottom band of the bottle — from just above the inner bottom (`BEAKER_INNER.bottom` − `BASE_GLASS_RISE_RATIO` = 0.02) down to the plate's bottom edge (v=1) — gets a denser overlay (`getBaseGlassTexture`, deep indigo, alpha = `baseGlassAlpha(u, v)` = `baseGlassFactor(v)` × `BASE_GLASS_MAX_ALPHA` = 0.45 smoothstep, with the same 12% edge fade as the feather mask baked into the texture's left/right/bottom edges via `baseGlassEdgeFactor`, so the band's rectangle never shows a hard edge where the photo dissolves) drawn right behind the blocks. This makes the thick glass base the bottom row visibly rests on, removing the floating look of bottom-row blocks.
- Plates are loaded once in the `main.ts` bootstrap. If loading fails or is unavailable (e.g. jsdom tests), every layer falls back to null and the game runs plate-less as before; plates are a decorative layer, never a gameplay dependency.
- Do not re-introduce vector stand-ins that compete with the photos (the v1 beaker frame bands, board background + violet frame lines, rectangular water glints were all removed for this reason). The water-surface line is the one exception: drawn thin over the photo's waterline at low alpha, with glints following the wave shape.

### Effect Artwork (`src/assets/fx-*.png`, `src/assets/effects.ts`, Issue #82)

Clear/entry effects are photographic artwork sprites, generated for this purpose — vector stand-ins (radial crack strokes, layered glow circles, ring-and-dot bubbles) read as flat "round patterns" and were rejected in playtest. All artwork is generated on a **pure black background with a bright subject only**, then post-processed with PIL: **luminance is converted to alpha** (black → transparent, bright → opaque, RGB kept as-is), the result is trimmed to the content bounding box and downscaled. Because alpha comes from luminance, the artwork composites over the plates with no visible box or edge.

| Asset | Content | Size | Variants |
|---|---|---|---|
| `fx-crack-{1..4}.png` | Realistic radial glass-crack patterns (impact core, branching fractures, concentric arcs), white lines | 160×160, ≈34–47 KB each | 4 |
| `fx-glow-{1,2}.png` | Soft radial light glow / halo ring of light, white | 160×160, ≈33–36 KB each | 2 |
| `fx-bubble-{1..4}.png` | A single photorealistic soap/water bubble: bright rim, specular highlight, subtle iridescence | ≤96×96, ≈15–22 KB each | 4 |
| `fx-droplet-{1,2}.png` | A small cluster / crown of splash water droplets and streaks | ≤96×96, ≈14–21 KB each | 2 |
| `fx-condensation-{1..3}.png` | A single water droplet clinging to glass, front view: bright rim, specular highlight (phase 2) | ≤96×96, ≈9–20 KB each | 3 |
| `fx-ray-{1..4}.webp` | Soft blue-white light shafts on black (phase 2; **reused from another project of kako's own** — downscaled copies) | 512×768, ≈8–16 KB each | 4 |

Total added weight ≈442 KB for all 19 files (phase 1: ≈347 KB / 12 files; phase 2: ≈95 KB / 7 files — condensation ≈44 KB, rays ≈52 KB). Loading follows the plates pattern (`loadEffectTextures()` awaited in the `main.ts` bootstrap alongside `loadPlates()`); a texture that fails to load stays null and that artwork element is simply not drawn — there is no fallback to the old vector drawing.

- **Variation scheme (no stamped look)**: every use picks a variant, rotation, horizontal flip and scale from a seeded rng — `ghostRand(seed)` per clear ghost in `BoardRenderer.drawGhost`, the injected rng per particle in `BubbleParticleSystem` / `SplashDropletSystem`. The crack is drawn twice (a dark-tinted, slightly larger and offset pass under a white-tinted pass) to keep the "dark groove + white edge" read of real glass cracks; the gas glow is one block-colour-tinted glow sprite plus a smaller white core pass.
- **Cracks stay on the block's surface (Issue #98)**: a crack runs on the glass, never outside it. Both crack passes keep their generous 1.35–1.65× scale, rotation and flip, and are centred on the body centre drawn in that frame (the dark pass offset by +0.8 from that body centre, not from the ghost/cell centre — a crack is in the glass, so it moves with the jittering body). They are clipped by a mask shaped as the clearing block's own silhouette — the same rounded rect the body is drawn with in that frame (centre including the crumble jitter, size = cell × body scale, pad 0.75×ratio, radius 8×ratio; the glass texture's visible body is measured to use exactly this inset, so the mask matches the visible glass in both the texture and vector draw paths), for the crack's drawn extent, not just its centre. That geometry coincidence between the two body paths holds only when `cellSize === CELL_SIZE (48)`: the glass texture's insets are based on its logical size 48, while the vector path scales by `sizePx / cellSize`. Production always satisfies this precondition — `PlayerBoard` constructs the renderer with `cellSize: CELL_SIZE`. The crack pattern being cut by the block's silhouette is the desired read. This containment is crack-only: the gas glow is light emitted by the block and the shards are fragments that have already left it, so both may extend beyond the silhouette.
- **Bubbles are underwater-only**: a bubble whose top reaches the water surface (board y=0) pops and disappears, in both the ghost bubble-ify stage (fade-out as it nears the surface, never drawn above it) and `BubbleParticleSystem` (removed at surface contact, all kinds). Nothing bubble-shaped may ever appear in the air above the water.
- **Water entry is droplets, not bubbles**: at entry the surface shows the ripple (unchanged) plus 8 small droplet sprites (`SplashDropletSystem`) launched upward from y=0 with gravity (380 px/s²), their centres/trajectories living only above the surface (y≤0) and dying when they fall back to it (at spawn the sprite may straddle the surface line, like a real half-submerged splash) — water drops in the air are the physically right read for a splash.

### Ambience (Issue #82, phase 2)

Three always-on, gameplay-unrelated ambient systems make the beaker feel alive while nothing is happening. All are decorative sprites with alpha/scale animation only (no shaders, no per-frame asset generation), and none of them may reduce the readability of blocks, numbers or the waterline.

- **Ambient bubbles**: even during idle play, 1–3 small bubbles occasionally rise through the water. `BoardEffects` runs a scheduler (interval `AMBIENT_BUBBLE_INTERVAL_MIN/MAX_MS` = 2500–6000 ms, count `AMBIENT_BUBBLE_COUNT_MIN/MAX` = 1–3) that emits kind `'ambient'` bubbles from the bottom row of a random column. The ambient variant is smaller (radius 1.5–3.5 px), fainter (alpha 0.35) and slower (−20…−34 px/s, life 9–15 s) than the land/clear variants, and obeys the same underwater-only rule (pops at the surface). Emission happens only while the board is playing (`PlayerBoard` sets `BoardEffects.setAmbientActive` from `state.status` every frame); existing bubbles keep rising after pause/game over, but no new ones spawn. Note: the bubbles that were baked into the beaker plate photo in Issue #82 were removed in Issue #92 (the plate was edit-regenerated clean) — the ambient bubbles are now the only bubbles in the water, layered on top of the clean plate.
- **Condensation (`CondensationSystem`)**: droplets form on the **outside surface** of the glass — over the plate and, since Issue #92, strictly **inside the beaker's outer silhouette** (the measured glass outline `BEAKER_SILHOUETTE_PROFILE` in `plates.ts`, not the plate's rectangular bounds), for the sprite's drawn extent, not just its centre. Since Issue #94 the placement covers the whole outer surface, weighted toward the **front glass over the water area** (the board rectangle, on a centre basis: a front spawn's **centre** lies inside the board rectangle, while its drawn extent is constrained by the silhouette rather than by the board rectangle — physically, condensation forms on the cold surface in contact with the water): regions are picked by weight (`CONDENSATION_REGION_WEIGHTS`: front 5 / top 2 / left 2 / right 1, via the pure function `pickCondensationRegion`) among the front glass, the glass margins left/right of the board and the glass band above the waterline (the side/top regions keep `CONDENSATION_PLATE_MARGIN_PX` = 6, `CONDENSATION_BOARD_MARGIN_PX` = 3 and `CONDENSATION_WATERLINE_MARGIN_PX` = 6 of centre clearance, plus a per-droplet spawn clamp by the droplet's maximum display radius — `condensationMaxHalfExtents`, worst case 12.8 px half-width / 25.6 px half-height). Droplets on the front glass are kept small and faint so gameplay readability is untouched, but the size band is decided by the region **drawn**, not the region finally placed in, and is kept even when placement falls back to another region (fallback does not change rng consumption): a front draw uses base size 6–7.5 px (`CONDENSATION_FRONT_SIZE_MIN/MAX_PX`), a draw for any other region uses 9–16 px, so a small front-drawn droplet may end up in the left/top regions and a 9 px droplet drawn for another region may end up on the front. The effective constraints on a droplet actually placed on the front are therefore not the 6–7.5 px band but a maximum display width of 12 px (`CONDENSATION_FRONT_MAX_DISPLAY_PX` = base × growth) and alpha capped at `CONDENSATION_FRONT_ALPHA` = 0.5 (vs `CONDENSATION_BASE_ALPHA` = 0.85). A droplet whose drawn extent cannot fit a region inside the silhouette (the right glass wall is only ≈5 px wide at board scale, thinner than any droplet) tries the other regions in turn and is not spawned at all if it fits nowhere. Droplets also **never overlap** (Issue #94): treating each droplet as a circle of radius = max(halfWidth, halfHeight) of its drawn extent, every pair keeps centre distance ≥ r_i + r_j + `CONDENSATION_MIN_GAP_PX` = 3 for its whole lifecycle — enforced at spawn (checked with each droplet's maximum future radius, `condensationMaxRadiusPx`), during growth (growth is capped by the pure function `condensationGrowthLimit` before a droplet can touch a neighbour) and while running (a droplet is removed before its movement/elongation can interfere with another). Droplets in the side margins run down following the glass outline — their x tracks the silhouette's taper at the rounded bottom — and are removed before they can leave the silhouette or enter the board rectangle. A droplet that starts running from the top band may cross the waterline (y=0) onto the front glass (same continuous glass surface; before Issue #94 it was removed at y=0) and from that moment is treated as a front droplet (size/alpha caps and front removal rules apply — with one one-frame exception: the alpha cap switches on that same frame, but the 12 px display-width cap only takes effect from the next frame, so the transition frame itself is exempt from the width cap); front droplets run down along the surface and are removed before crossing the beaker's bottom silhouette (`BEAKER_SILHOUETTE_BOTTOM_V`). At most `CONDENSATION_MAX_ALIVE` = 3 droplets (Issue #94, was 6; spawn every `CONDENSATION_SPAWN_INTERVAL_MIN/MAX_MS` = 7000–16000 ms, was 1400–3800 ms) fade in over 800 ms, grow slowly to 1.3–1.6× over 4–9 s, then sit; every `CONDENSATION_RUN_CHECK_INTERVAL_MS` = 1000 ms each sitting droplet has `CONDENSATION_RUN_CHANCE_PER_CHECK` = 0.08 probability (was 0.16) to start running: it accelerates downward (300 px/s² from 12 px/s), elongates slightly, fades, and is removed after `CONDENSATION_RUN_MAX_DISTANCE_PX` = 150 px or at the plate's lower area. Droplets that never run fade out after `CONDENSATION_SIT_MAX_MS` = 14000 ms of sitting. Spawn timing, region and size are all randomised so it never reads as a loop. The system is attached per board in `PlayerBoard` (front glass surface, above the beaker front layer) wherever a beaker plate is shown — single (landscape/portrait) and versus alike.
- **Moonlight rays (`MoonlightRays` + `moonlightParams`)**: a port of a "moonlight" ambient effect from another project of kako's own (reuse explicitly permitted). The parameter system is ported faithfully (the scheduling loop is re-expressed as a Pixi `update`): interval 30–120 s uniform; duration weighted (20% → 2–4 s, 15% → 4–6 s, 65% → 6–11 s); peak weighted (10% → 0.06–0.12, 10% → 0.12–0.20, 72% → 0.20–0.35, 8% → 0.35–0.40, capped at 0.40); a second layer with probability 12% (different image, gain 0.65); per layer: image index, flip, base angle ±10°, swing ±(4–9°) smoothstepped, offsetX ±0.34, offsetY −0.13…0, scale 0.9–1.3 (+6% growth over the appearance), saturation 0.08–0.60 at hue 215°, horizontal travel ≈20% of view width per 9 s scaled by duration (clamp 1.2), vertical drift coupled to the travel direction (`0.04 × 0.3` factor); envelope fade-in 22% of duration clamped to 0.6–2.0 s, fade-out 33% clamped to 0.8–3.0 s, smoothstep easing; pivot X per image [0.90, 0.93, 0.95, 0.88]; image aspect 1.5; base width 1.8× view width. Rendering differs from the original only in mechanism: 1–2 sprites with `blendMode: 'screen'`, tint = HSV(215°, saturation, 1) as an RGB colour (Pixi tint multiplies; with screen blending over the dark environment plate this reads as blue shafts), alpha = peak × envelope × gain. Placement is strictly background: one `MoonlightRays` sits on the stage above the environment plate and below the scene world in `main.ts`, so it appears wherever the stage backdrop is the visible background (single/portrait/versus/result) with no synchronisation to game events — it runs on its own clock, and while idle its `update` is only a timer check. One caveat: the title and options screens draw their own full-view environment sprites inside `TitleScene` / `OptionsScene`, which cover the stage layer, so the rays are not visible there (the scheduler keeps running regardless). The ray artwork is the original project's actual files, downscaled from 1024×1536 to 512×768 (≈52 KB total).

### Nixie Score Display (`src/assets/nixie-*.png`, `src/assets/nixie.ts`, `src/scenes/NixieScoreDisplay.ts`, Issue #109)

The score display is scene furniture, not an effect: a Nixie-tube desk display standing in the room — glowing orange filament numerals inside glass tubes, seated in a walnut-and-brass plinth. It replaces the plain-text score (`SCORE: {score}`, Inter 24px) that sat at the top right until Issue #109. The artwork follows the same generation pipeline as the effect artwork (generated on black, PIL luminance→alpha, uniform 96×144 glyph canvas); the plinth is opaque furniture, so it instead gets the beaker plate's feathered-rect alpha treatment. Loading follows the plates/effects pattern (`loadNixieTextures()` in the `main.ts` bootstrap).

| Asset | Content | Size |
|---|---|---|
| `nixie-digit-{0..9}.png` | Glowing orange Nixie filament numeral inside a glass tube | 96×144, ≈18–20 KB each |
| `nixie-plus.png` | `+` sign for the gain delta, same tube treatment | 96×144, ≈31 KB |
| `nixie-colon.png` | `:` separator for the elapsed time, same tube treatment | 96×144, ≈28 KB |
| `nixie-base.png` | Walnut + brass plinth the tubes sit in, feathered edges | 512×89, ≈64 KB |

Total added weight ≈313 KB for all 13 files.

- **Three readouts in one unit (single play)**: the total score in the main tubes (6 digits, zero-padded, growing a tube rather than truncating past 6 digits); the latest clear/chain gain as `+N` in smaller tubes below-left — gains arriving within a 3 s window accumulate into one sum and the window restarts, then the delta fades out (120 ms fade-in, 600 ms fade-out at the window's tail); and the elapsed time since start in smaller tubes below-right, `MM:SS`, switching to `H:MM:SS` at ≥1 h.
- **Fallback**: if any digit texture fails to load, the unit falls back to the old plain Inter text display — the artwork is a decorative layer, never a gameplay dependency.
- **Single play placement**: the unit hangs in the band above the board, fit-scaled to that band (`scoreDisplayFitScale`: landscape ≈0.929, portrait 1.0) so it never overlaps the board.
- **Versus**: each player gets a compact score unit (score + delta only, scale 0.62) above their own board, with a thin accent bar under the plinth in the player colour (P1 green `#10b981` / P2 amber `#f59e0b`); one shared elapsed-time unit (scale 0.8) sits top-centre. In the versus compact units, a 7-digit score grows leftward from the unit's right anchor by ≈14 px past the plinth's left edge — the same right-anchored growth the full unit sanctions; the unit width itself does not change.
- **Glass sheen**: a thin Canvas-generated vertical-gradient sheen sprite is layered over both glyph rows (alpha ≈0.35 over the score row, ≈0.3 over the small row) as the glass tubes' sheen layer — a light layer on the tubes, not a drawn light effect.
- **Digit strengthening (Issue #177)**: the glyph artwork is not regenerated; instead each glyph row carries a `ColorMatrixFilter` built from the pure `nixieDigitStrengthMatrix()` in `src/game/scoreDisplay.ts`, scaling RGB by `NIXIE_DIGIT_COLOR_GAIN` (1.18) and alpha by `NIXIE_DIGIT_ALPHA_GAIN` (1.35), with **no offset term** — the black parts of the tube are never lifted, so the tube as a whole does not wash out. Because the glyphs are luminance→alpha artwork, the stronger alpha gain is what thickens and darkens the filament read; the colour gain saturates the highlights, so the net effect is gamma-like (mid-tones rise relative to the peaks). This filter is artwork-only: the plain-text fallback path does not get it.
- **Soft shadow behind every unit (Issue #177)**: a soft black shadow is laid behind every unit — the single-play full unit, the versus compact units and the shared time unit alike — so the display reads as standing in the room against the environment plate. The shadow texture is Canvas-generated (black fill eroded from all four edges by linear `destination-out` gradients, the same feather technique as the plates): the shadow rectangle is the unit expanded on all sides by unit height × `NIXIE_SHADOW_MARGIN_RATIO` (0.18, pure `nixieShadowRect()` in `src/game/scoreDisplay.ts`), the sprite's alpha is `NIXIE_SHADOW_PEAK_ALPHA` (0.5), and the feather spans `NIXIE_SHADOW_FEATHER_RATIO` (0.38) of each texture edge, so **the shadow's alpha always reaches 0 at the outer edge of its rectangle — there is no hard-edged black plate or visible rectangle boundary**. If the texture cannot be generated (e.g. jsdom), the unit simply renders without a shadow, per the decorative-layer contract. The fallback text path also attempts the shadow.
- **Per-digit flicker (Issue #177)**: every glyph row flickers subtly and constantly, like a real Nixie tube. The brightness multiplier is the pure `nixieFlickerAt(nowMs, glyphIndex)` in `src/game/scoreDisplay.ts`: a weighted sum of two sine waves (primary rate `NIXIE_FLICKER_RATE_RAD_PER_MS` = 0.011 rad/ms, ≈570 ms period; secondary at ×`NIXIE_FLICKER_SECONDARY_RATE_RATIO` = 2.33 with weight `NIXIE_FLICKER_SECONDARY_WEIGHT` = 0.3 and its phase taken at ×`NIXIE_FLICKER_SECONDARY_PHASE_FACTOR` = 2 of the primary phase, so the pattern never reads as a plain repeating sine), giving a multiplier in 1 ± `NIXIE_FLICKER_AMPLITUDE` (0.035) with time-average exactly 1.0. That mean is a pure-function property: at render time each sprite's alpha is clamped to ≤ 1, so on full-alpha rows the rendered flicker is only the [0.965, 1.0] portion of the multiplier — the dimming side. Each glyph's phase is offset by glyph index × `NIXIE_FLICKER_PHASE_STEP_RAD` (2.4 rad), so digits never pulse in sync. The value is deterministic — derived only from the display's own accumulated clock (`nowMs`, advanced in `update`), never from the wall clock or randomness — and on the delta row it composes **multiplicatively** with the delta fade alpha (the 3 s window, 120 ms fade-in and 600 ms fade-out are unchanged; the flicker never replaces the fade). The fallback text path also attempts the flicker (each text row treated as one glyph at its row's index, composing with the delta fade the same way). This supersedes the pre-#177 score-row-only sine wobble (0.96 + 0.04·sin).
- **Layout unchanged (Issue #177)**: the polish above is rendering-only. The top-fixed placement, fit scale, unit dimensions, row layout and versus arrangement are exactly as specified in the bullets above; no position, size or anchor changed.
- **Visual sign-off (Issue #177)**: the constants above fix the mechanism and its bounds, but whether the digit strength and shadow intensity actually read well is a visual judgement that belongs to the user on a real build — the values are not signed off by tests or by this document.
- **Clock semantics**: the elapsed clock starts at scene initialisation (`initWithState` / `initWithStates`), so a restart resets it. In score attack, a restored state starts at 0: the display's internal clock is scene-layer runtime state and does not depend on `GameState` for the displayed elapsed time. The exception is time attack (Issue #108, revised in #148): `GameState.elapsedMs` is canonical and the display syncs to it via `setElapsedMs`, so a restored run displays from the saved elapsed time (in versus, the shared display syncs to the max of both boards' `elapsedMs`). It advances only while playing.
- **One layout in both modes (Issue #148)**: the single-play unit is always the `full` layout (score + delta + elapsed) in both game modes. Issue #108 forced a time-only layout in time attack; that linkage is abolished — time attack is now the target-clearing game itself and also scores, so the score stays visible during play, and the clear time is shown on the result screen instead. Only the clock's drive differs by mode (above), not the layout.

### Glass Blocks (`src/scenes/effects/glassBlock.ts`)

Blocks are translucent coloured glass dice, pre-rendered per value (1–7) to Canvas textures at 4× supersampling (192 px per 48 px cell) and shown as sprites:

- **Real see-through body**: body gradient alpha 0.44–0.60 (stops `GLASS_BODY_ALPHA_TOP` 0.50 / `GLASS_BODY_ALPHA_MID` 0.44 / `GLASS_BODY_ALPHA_BOTTOM` 0.60; lowered one step from 0.52–0.68 in Issue #79 so the see-through extends through the block interior, not just its rim), brighter and more transparent at the top, deeper and heavier at the bottom, so water, caustics and blocks behind show through tinted. Surface layers (bevel light/shadow, specular highlight, fresnel rim) keep their strength so the block still reads as solid glass, not a thin film, and the opaque dark embossed numbers stay fully readable even through the semi-transparent water.
- **Tight packing**: body 46.5 px in a 48 px cell (96.9% occupancy), leaving only a 1.5 px hairline gap between neighbours. No full-texture colour bleed and only a small in-cell drop shadow, so neither recreates a visible groove in the gap.
- **Embossed numbers**: engraved look — the digit is drawn opaque in a deeply darkened body colour (darken 0.74, α1.0) with a dark shadow rim above and a light rim below, large and readable even over bright caustics. The number itself does not show through; the engraved groove is the readable part.

### Motion (p5-like, rendering only)

Game logic, grid and physics are untouched; only drawn positions are interpolated (`BoardRenderer`):

- Spring follow (stiffness K=210, damping ratio 0.82) from logical to drawn position. **No landing squash** (Issue #106): the blocks are hard glass and must not deform — motion is position interpolation only, the shape stays a rigid square. Landing and clear sounds are synthesized glass sounds (whisky-ice clink with per-play variation / sharp crack), not soft thuds; see the sound section of `docs/architecture.md`.
- Falling blocks drift on a sine (≈2.4 px, ≈3.5 s period) and leave faint afterimages; settled blocks breathe ±0.7 px with per-cell phase.
- **Spawn from above the beaker (Issue #68, gap redefined in #75)**: a new block appears in the sky at board y=-2..-1 (`SPAWN_ROW = -2`), so its bottom face hovers exactly one cell (48 px) above the waterline, and falls in from there — it does not pop in at the water surface. While its centre is above the waterline it free-falls (gravity only, no buoyancy/drag; ≈0.41 s to water entry at ≈7.5 row/s (theoretical ≈7.3 row/s)). On water entry, the entry zone (the top `ENTRY_DRAG_DEPTH_ROWS` = 1.5 rows, with extra drag `ENTRY_DRAG` fading out by smoothstep) slows it softly to ≈5.2 row/s before it re-accelerates toward the underwater terminal velocity ≈7.5 row/s (Issue #81). The falling block's interpolation state is tied to that block object; when a new block spawns, the interpolation restarts at the spawn position instead of springing back from the previous block's landing position (no pop-back).
- **Air phase (Issue #71)**: the spawned block first hovers in the air (at `SPAWN_ROW = -2`, one cell of clear space under it, Issue #75) for `AIR_PHASE_MS` (2000 ms) — no underwater physics, its logical row stays at the spawn row while the existing sine sway keeps it alive visually, and the player picks a column. Only after the timer (or a ↓ press, which ends the phase immediately) does it start falling. The hover is a logic phase, not a new visual treatment: no extra graphics are drawn for it.
- **Rotation animation (Issue #141)**: logical rotation is instant at input and is judged on the final cell placement only (the swept path is never collision-checked), but the drawn piece must not snap: `BoardRenderer` interpolates the visual angle around the anchor (pivot) from the old orientation to the new one over `ROTATION_ANIMATION_MS` (100 ms, ease-out; math lives in the pure module `src/game/rotationAnimation.ts`). A repeat rotation mid-animation — including the opposite direction — restarts from the current visual angle, so the drawn angle never jumps; lateral moves apply to the logical position at once and are not delayed by the interpolation. Single-cell pieces show no visible rotation, as before. Rendering only, like everything in this section: no new colours, shapes or graphics are introduced.
- **Gravity settle continuity (Issue #164)**: the post-lock settle (Issue #143) and the post-clear chain gravity (Issue #107) move settled cells down one row per `GRAVITY_STEP_DELAY_MS` (50 ms) step, and that logical pace is unchanged. The drawn cell must not restart its spring on every step: `BoardRenderer` transfers the cell's existing interpolation state (drawn position and velocity) to the new logical cell, so consecutive steps read as one continuous spring fall that settles exactly on the final cell. The transfer matching is per column, value- and order-based, and allows a drop of up to `GRAVITY_VISUAL_TRANSFER_MAX_DROP_ROWS` (2) rows between two draws (a long frame / stall of roughly 50–100 ms between draws); matching math lives in the pure module `src/game/gravityVisualTransfer.ts`. Cleared cells never transfer (their interpolation state is already discarded by the clear notification, so ghosts remain notification-only), landed piece cells keep the falling-block handoff of Issues #68/#110, and freshly placed or restored cells keep the existing spawn-from-14-px-above behaviour. Rendering only, like everything in this section.
- **Overflow cells above the waterline (Issue #71, generalized in #110)**: a cell that lands on a full column rests above the waterline (board y=-1, or higher when several overflow cells stack in one column) instead of overwriting the top cell. Overflow cells are drawn with the same spring interpolation as settled blocks, so blocks visibly sitting above the water-surface line are themselves the "above this line is out" cue — no additional marker is drawn (the water-surface line remains the only sanctioned vector cue, and extra bands would compete with the photographic plates).
- **Water-entry splash (Issue #68, droplets since #82)**: nothing splashes at spawn time. The splash fires when the falling block's centre crosses the water surface (board y=0): a restrained ripple (intensity 0.7) plus 8 splash droplets arcing above the surface — quieter than the landing splash (intensity 1.0, 4 underwater bubbles). Entry never emits bubbles: bubbles rising into the air above the surface read as physically wrong. Since Issue #131 the same moment also plays a synthesized watery "pochan" splash sound (`block-splash`), fired from the same once-per-piece latch as the visual splash; every synthesized sound picks one of several variants at random per play plus a subtle random pitch shift (see the sound section of `docs/architecture.md`).
- **Clear = phase change into bubbles**: a cleared block crumbles/collapses in place (photographic crack sprite + polygon shards), emits light as it gasifies (photographic glow sprite tinted with the block colour, brightness on a sine curve), then becomes a column of rising photographic bubbles from the same position, which fade out before they can cross the water surface. It must read as "the block turns into bubbles", not as a plain fade-out.

### Next Panel (`src/scenes/NextPanel.ts`, Issue #68)

The next two pieces are always visible, stacked vertically just outside the right edge of the board (12 px gap), with no panel background or frame — the plates carry the texture, the panel is only glass-block previews (same glass textures as the board). **No text labels at all** (Issue #73): an earlier design used "NEXT" / "ON DECK" labels, but "ON DECK" (61.9 px wide) did not fit in the space beside P1's panel in versus mode and overlapped P2's board; after also considering numeric labels, the final decision (kako, 2026-12-06) was to drop labels entirely and let the existing visual hierarchy carry the order.

Since Issue #110 the previews show whole multi-cell pieces: each piece's bounding box is fitted into the slot (40 px / 32 px) and centred, with every cell drawn as a glass block carrying its own number. A single-cell piece renders exactly as the old single-block preview did.

| Element | Spec |
|---|---|
| First preview (next piece) | piece fitted into 40×40 px, alpha 1 |
| Second preview (the one after) | piece fitted into 32×32 px, alpha 0.85, centred under the larger preview |

- Queue changes animate smoothly (Issue #103, 300 ms ease-out; interpolation math lives in the pure module `src/game/nextAnimation.ts`): when the queue advances, the old second preview interpolates position, size and alpha into the first preview's pose, the new second preview eases in from slightly below and transparent, and the old first preview flies continuously from the panel to the falling block's spawn position (`SPAWN_ROW`), growing 40 px → 48 px (one cell) — the board renderer suppresses its own falling-block drawing during the flight so the handoff has no double image. An advance is never inferred from the queue values (a `[v, v] → [v, v]` advance is indistinguishable from a rewrite by values alone): `PlayerBoard` passes an explicit advance signal, detected from the appearance of a new falling block, so every real spawn flies — including duplicate-value queues — and a non-spawn queue rewrite never does. The flight target is not frozen at spawn either: it is re-derived every frame from the position the board renderer actually draws the falling block at — the spring-followed position including the ±2.4 px sine sway — so moving the block during the 2000 ms air phase retargets the 300 ms flight and it lands at the position the block was drawn at as of the last completed draw when the suppression lifts. (Only on the spawn frame, before the renderer has drawn the new block, is the target derived from the block's logical column and row instead; the renderer's interpolation starts at that logical position, so in y the fallback matches the first drawn position, while in x the two differ by the sway term (≤2.4 px) because the fallback is purely logical and the first drawn position includes the sway — the flight rebases continuously onto the drawn position, so no visible jump results.) Retargeting is continuous, never a jump: when the target changes mid-flight, the flight segment is rebased — the preview's current pose becomes the new segment start and it interpolates from there to the new target over the remaining animation time (the promoted/entering previews keep their original timeline). The target also tracks descent: if the player soft-drops during the flight, the block leaves the spawn row and the flight follows it down, handing off at the block's drawn position as of the last completed draw instead of snapping back to the spawn row or to the block's logical position. If the block locks during the flight — a hard drop, or a landing on a nearly full column — the flight and the suppression end immediately in the same processing cycle and the previews settle to their resting poses: the locked block is drawn once, as a settled board cell, and never doubles with the flying preview. The landing targets the real block's drawn position and size: because the target comes from the renderer's drawn position (spring-followed, sway included), it does not differ by the sway amount or by the spring's lag behind the logical position during a fast fall. The target is injected at the top of a frame from the position recorded by the previous frame's draw, while on the completion frame the renderer draws the block at that frame's newly stepped position, so the residual difference at handoff is not zero: it is at most the block's motion over the final frame(s) — small and bounded by per-frame motion, not by spring lag (during a sustained fast fall at 12 cells/s, ≈9.6 px/frame at 60 fps, that can be on the order of ~10–19 px in y). The resting poses (sizes, alphas, vertical rhythm) are exactly as specified above; the animation only passes through them.
- Size and alpha hierarchy (40 px full-strength → 32 px slightly faded), plus vertical position, is the only ordering cue; no labels, no numeric ordering labels, decoration or frames (the numbers engraved on the glass previews themselves are part of the blocks, not ordering labels).
- The vertical rhythm is unchanged from the labelled layout: the first preview's top sits 22 px below the panel origin and the second preview's top at 100 px, so panel placement relative to the board is exactly as before.
- In versus mode each panel sits outside its own board's right edge (12 px gap, 40 px wide — the panel's content width is exactly the 40 px preview width now that no label extends beyond it). The boards are 240 px wide with a 96 px gap between them (`VERSUS_BOARD_GAP_PX`, widened from 64 px in Issue #75), so P1's panel sits inside that gap: 12 px clear on its left and 44 px between its right edge and the P2 board. The free width beside P1's panel (panel left edge to the P2 board) is 84 px — the 61.9 px-wide English "ON DECK" label considered in Issue #73 would have fitted with 22.1 px of clearance instead of overflowing onto the P2 board, though Issue #73 ultimately removed the labels entirely. For P2 there is no following board, so the panel protrudes to the right of the P2 board, ending 52 px beyond its right edge. The whole versus content — both boards, the gap and P2's protruding panel — spans 628 px and is centred as one composition (`versusLayout` in `src/scenes/layout.ts`), leaving balanced 86 px margins on both sides of the 800 px view; the content's centre now coincides with the view centre (previously only the 544 px boards-plus-gap unit was centred, which put the content centre 26 px right of centre).

### Title Screen (`src/scenes/TitleScene.ts`)

Highly crafted yet simple: a full-bleed generated image, a logo, one beaker motif, and a plain text menu — nothing else.

- Full-bleed environment plate with a thin navy grade (α0.28) for text legibility.
- Logo in two tiers: small 「アマヌマ」 (15 px, letter-spacing 14, cap-like) above the `amanuma` wordmark (60 px, letter-spacing 8), optically centred by compensating the trailing letter-spacing. A 1 px cyan waterline runs under the wordmark with exactly two bubble rings at its right end; the line breathes (alpha ±0.25).
- One hero beaker (same photo, feather-masked) in the centre with ~10 ambient bubbles rising slowly inside it; generous empty space around it.
- **Menu items are plain text, not button-like buttons**: 「シングル / 対戦 / 設定 / 終了」 at 20 px, letter-spacing 6, no frames or fills. Only on hover do a cyan glow and underline fade in. The tap target is the full row (220×42; the row height was tightened from 46 px in Issue #85 so all four items' text fits inside the 650 px view below the hero beaker). Two accepted exceptions in landscape: the 42 px row height is below the 48 px minimum tap-target principle, and the last row's tap target (「終了」, centre y +312, half-height 21 px) extends 8 px past the bottom edge of the view's half-height (333 vs 325) — the text itself fits, only the tap area overflows, which is harmless in practice and locked in by tests.
- **「つづきから」 row (Issue #133)**: when — and only when — a resumable save exists, one additional plain-text row 「つづきから」 appears in the main stage one row above 「シングル」, at the same row pitch and with the same plain-text treatment (same size, letter-spacing, hover glow/underline and full-row tap target) as the four standing items. The four standing rows do not move to make room. The row never appears in the mode/difficulty selection stage, and with no resumable save it is absent entirely — the menu is exactly the four rows above. Boot always lands on this title screen (Issue #133 removed the auto-restore boot), so this row is the only way back into a saved game.
- Explanatory text is kept to a minimum: no subtitle and no key hints on the title screen (keyboard controls still work).
- **Mode / difficulty selection stage (Issue #108, two modes since #148)**: choosing シングル / 対戦 does not start the game; it swaps the four menu rows in place for a selection stage of the same four plain-text rows at the same positions and row pitch — 「モード：〜」 and 「難易度：〜」 (each tap cycles the value: タイムアタック → スコアアタック; やさしい → ふつう → むずかしい), 「はじめる」, 「もどる」. The defaults are タイムアタック / やさしい. No frames, fills, extra explanatory text or new colours: the current value is carried by the row's own text, exactly like the main menu. The hero beaker, logo and background are unchanged, and the counter/version stay title-only as before.
- **Portrait composition (Issue #85)**: in a portrait window the title screen uses the dedicated portrait view (420×740, see §8) instead of the letterboxed landscape view. The same design language applies unchanged — the environment plate covers the whole portrait frame (cover), and the composition is re-stacked vertically: logo group in the upper area, the hero beaker (320 px tall) in the centre, and the four menu items below it at a 46 px row pitch (full-row tap target 220×46). All positions come from the pure `titleLayout` function in `src/scenes/layout.ts`. In landscape the logo group and hero beaker are as before, but the menu's start position and row pitch were changed for the four-item menu (start 222 → 186, pitch 46 → 42).

### Options Screen (`src/scenes/OptionsScene.ts`, Issue #85)

Opened from the title menu's 「設定」. It was created because the in-game mute overlay's bare "ON" label did not say what it toggles; the options screen names the setting instead. Since Issue #134 the overlay is gone entirely, so this screen's sound row is the only visible sound toggle (the M key shortcut toggles the same `SoundManager` state). Same design language as the title screen, nothing more:

- Full-bleed environment plate with the same thin navy grade (α0.28) for text legibility; no hero beaker, no logo.
- Heading is minimal: a small 「設定」 only (15 px, letter-spacing 14, like the title's Japanese cap label). No explanatory text.
- **The only player-changeable setting is the sound mute.** The single setting row 「サウンド ON / OFF」 is plain text in the title-menu style (20 px, letter-spacing 6, no frames or fills, hover glow + underline, full-row tap target 220×46) and toggles `SoundManager.toggleMute()`; its label re-renders from `SoundManager.onMuteChange`, so it always shows the current state. Do not invent further settings here — none exist.
- A 「もどる」 row in the same plain-text style returns to the title screen. The title BGM (`bgm-title`) keeps playing across the options screen; no BGM switch happens.
- **Portrait composition (Issue #85)**: in a portrait window the options screen also uses the portrait view (420×740, see §8). The environment plate covers the whole portrait frame (cover); the heading, sound row and back row are spread vertically (heading −216, sound row −32, back row +48 in centre-origin coordinates) with the row height kept at 46 px so every row stays comfortably tappable. Positions come from the pure `optionsLayout` function in `src/scenes/layout.ts`; the landscape composition is the 800×650 layout newly defined for this screen in Issue #85 (the options screen itself is new, so there is no earlier composition it could keep).
- The mute state is persisted as `amanuma:muted` in `SoundManager`; changes made anywhere (this row, the M key) re-render this row's label via `onMuteChange`.

### Back Button (`src/scenes/BackButton.ts`, Issue #134)

The way out of a run: a plain-text 「戻る」 at the top-left of the game screens, replacing the removed top-right mute overlay.

- **Placement / visibility**: fixed at the view's top-left (8 px margin, aligned with the score band's top) as a stage-level overlay, shown only while the single-player or versus game screen is active. It never appears on the title screen. The result overlay (which already has its own 「タイトルへ」 button) and the options screen (which already has its 「もどる」 row) do not get one — every screen keeps exactly one visible way back, in its own idiom.
- **Look**: the title-menu idiom, not a button — plain text 「戻る」 (Inter 20 px, weight 600, letter-spacing 6, no frame or fill), with the same hover response as the title / options rows (cyan glow + underline). The tap target is a full row of 46 px height and at least the label's width.
- **Behaviour**: tapping it (or pressing Esc, the same exit path) returns to the title screen. For single play, the in-progress state is first saved under the same rule as the existing auto-save (Issue #56: resumable `playing` / `paused` states only, never terminal states), so leaving does not silently discard a run — the save goes to the same single slot and resumable rule that Issue #133's boot plan reads, so on the next launch the title screen offers it through its explicit 「つづきから」 entry. Versus has no save mechanism (the save slot holds a single `GameState` only), so leaving a versus match saves nothing and leaves any existing single-player save untouched.

### Problem Panel (`src/lib/problemPanel.ts`, Issue #169)

The problem (seeded-puzzle) entry point: a minimal DOM overlay in the HTML shell, outside the canvas — the same layer as the footer, not an in-canvas scene element. It carries no artwork and introduces no new colours or fonts.

- **Placement / visibility**: fixed at the view's top-left (12 px), max-width 320 px, stacked sections with 8 px gaps. Exactly three visibility modes, switched by scene: on the title screen it shows the import section; during a seeded / problem run (single or versus) it shows the seed section; everywhere else (normal play, result, options) it is hidden entirely.
- **Look**: the HTML-shell glass-button idiom — Inter 14 px, white text on the `#0f0f1a` background family, inputs and buttons with a 1 px violet border (`rgba(124,58,237,0.5)`, the `primary` token) and 8 px radius; buttons use a translucent violet fill (`rgba(124,58,237,0.2)`) at weight 600. The seed readout uses tabular numerals.
- **Title mode**: a textarea for pasting problem text (JSON) with a 「問題を開始」 button, and a seed input with a 「シードで開始」 button — plain labelled controls, no explanatory text beyond the placeholders.
- **Game mode**: the current seed as `SEED: <seed>` text (the seed label and its copy button are hidden when the run has no seed), plus 「シードをコピー」 and 「リンクをコピー」 buttons that copy the seed and the share link to the clipboard (the link button is hidden when the current problem cannot be fully represented by a share link, i.e. it carries an explicit board or dealt sequence). A failed clipboard write is silent — the seed stays visible on the panel, so nothing is lost.
- **Solvability marker (Issue #175)**: game mode also shows a plain-text 「解あり検証済み」 label next to the seed, in the same seed-readout style — shown only when the current problem is verified solvable (the solver actually found a solution line, see rules.md「解あり検証」). Unverified problems show nothing: there is no "unsolvable" label, ever.
### Result Overlay (`src/scenes/ResultScene.ts` + `src/scenes/resultOverlay.ts`, Issue #150)

The end of a match is not a separate screen. When a match is decided, the game does not navigate away: the final board stays on screen, frozen, and the result is presented as an overlay on top of it.

- **Dim**: the overlay is the §6 overlay treatment — the `bg` colour (`UI_BG`, `#0f0f1a`, never pure black) filled over the whole view at alpha 0.55 (`RESULT_OVERLAY_DIM_ALPHA` in `src/scenes/resultOverlay.ts`). The dim is translucent on purpose: the final board must remain visible through it, never hidden behind an opaque panel.
- **Content**: unchanged from the former result screen — heading, score or elapsed time, win/lose, and the 「もう一度」 / 「タイトルへ」 actions, in the Issue #97 layout (spread over the full height in the portrait composition). Only the presentation changed, not the content.
- **Frozen board(s)**: single play keeps its final board; versus keeps both final boards, both frozen at settlement (the winner's board no longer keeps playing underneath). Frozen boards accept no input and do not advance.
- **Leaving is explicit only**: there is no auto-navigation and no timer — the overlay stays until the player chooses restart or back-to-title.
- **Layout follows the base game screen**: the overlay is composed for the board it covers — the portrait composition over a portrait single board, the landscape composition over the versus boards even in a portrait window.

### Glass Buttons (HTML shell only)
- Background: linear gradient with semi-transparent violet
- `backdrop-filter: blur(8px)`
- Border: 1px solid `rgba(124,58,237,0.3)`
- Border-radius: 8px
- Transition: `0.15s ease`
- Hover: brighter gradient, stronger border

### Touch Control Buttons
- Desktop: `64px` square
- Mobile: `52px` square
- Background: glass gradient (same as above)
- Touch-action: manipulation (prevent double-tap zoom)
- Minimum tap target maintained at 48px

### Game Canvas
- Size: `800px` wide x `650px` tall (landscape view; the portrait view for single play / title / options / result is `420px` x `740px`, see §8)
- Beaker bottom anchoring (Issue #75): in game scenes (single and versus) the board is anchored to the bottom of the view, not vertically centred. The margin is defined from the beaker plate's visible bottom edge — the plate extends ≈50.2 px below the board rectangle (`BEAKER_INNER` bottom .918) — as `BEAKER_BOTTOM_MARGIN_PX = 16` px (`src/scenes/layout.ts`). In the landscape view the board top sits at y≈103.8 (was 85 centred; plate-bottom margin was ≈34.8 px). Everything anchored to the board (waterline, blocks, effects, Next panel) follows as one unit.
- Border: none — the canvas has no border or frame; the scene artwork is full-bleed
- Glow: none — no `box-shadow` around the canvas
- Centered on page

### Player Indicators
- P1: `#10b981` (green) border accent
- P2: `#f59e0b` (amber) border accent
- Applied to the accent bar under each versus Nixie score unit's plinth and to side indicators

### Score Display
- Primary display is the Nixie-tube desk unit (see "Nixie Score Display" above): generated-artwork tube sprites on a walnut + brass plinth — no glass-morphism panel, no font numerals
- In versus, a thin player-colour accent bar runs under each unit's plinth
- Fallback only (any digit texture missing): plain numeric score in Inter 700, the pre-#109 display

## 5. Layout Principles

- Scene switching (title / single / versus / options) is instant — no slide, pan or zoom transition animation. The result is not a scene switch at all (Issue #150): it is an overlay over the frozen final board on the game screen itself (see "Result Overlay" above)
- The only in-game screen chrome besides the score display is the plain-text 「戻る」 at the top-left of the game screens (Issue #134); there is no mute overlay (sound is toggled on the options screen or with the M key). The one addition is the HTML-shell problem panel (Issue #169, see "Problem Panel" above): visible on the title screen and during seeded / problem runs only, and hidden in normal play
- Game canvas is the centerpiece, all UI radiates outward
- The Nixie score display sits in the band above the board (single play) or above each board plus a shared time unit top-centre (versus)
- Touch controls positioned below the canvas on mobile
- Vanilla CSS for the HTML shell
- PixiJS handles all in-canvas rendering
- Gap: 16px between UI sections

## 6. Depth & Elevation

| Level | Treatment | Usage |
|---|---|---|
| Background | Environment plate (photographic room) over the `#0f0f1a` page colour | Every scene — never pitch black, always a readable place |
| Ground | Contact shadow under the beaker plate (tinted indigo-violet, never pure black), plus the refraction sprite behind the water region | Grounding / glass optics — the beaker sits on the table and the water bends the background |
| Beaker | Beaker plate, feather-masked edges, caustics flowing over the board | Game area — the visual focus |
| Blocks | Translucent glass: transparent body layers + strong surface layers (bevel, specular, rim) | Gameplay pieces |
| UI panels | Glass blur + subtle shadow (HTML shell); the in-canvas score unit is Nixie artwork on its plinth, not a panel | Controls; score display |
| Buttons | Glass gradient + border (HTML shell only; the in-canvas title menu is plain text) | Interactive elements |
| Overlays | Dark semi-transparent bg | Pause screen, game over, and the result overlay (Issue #150): the `bg` colour (`UI_BG`, `#0f0f1a`) at alpha 0.55 (`RESULT_OVERLAY_DIM_ALPHA`) laid over the frozen final board, so the board stays visible through the dim while the result text reads clearly |

In-canvas depth comes from the photographs themselves and from the glass blocks' surface layers; in the HTML shell, glow effects (box-shadow with color) are the depth cue. Shadows use violet or cyan tints, never pure black.

## 7. Do's and Don'ts

**Do:**
- Let photorealistic plates carry environment, beaker, water and caustic light; keep code-drawn shapes simple and their motion spring/sine-based
- Keep a visible environment behind and around the beaker in every scene
- Keep glass blocks genuinely see-through (body α ≈0.44–0.60) with strong surface layers, 1.5 px gaps, and dark opaque embossed numbers
- Make clears read as a phase change: crumble → glowing gas → rising bubbles
- Keep the title screen minimal: full-bleed image, crafted logo, plain tappable text menu, almost no explanatory text
- Keep the game canvas frameless: no border or glow around it, so the scene artwork runs full-bleed to its edges
- Keep all HTML-shell transitions at `0.15s`
- Use glass morphism for HTML-shell buttons and panels
- Ensure touch buttons meet minimum 48px tap targets
- Distinguish P1 (green) and P2 (amber) consistently

**Don't:**
- Draw water or light as flat Graphics rectangles/gradients that read as rectangular combinations
- Leave the background pitch black or a flat colour void in-canvas
- Make blocks opaque, thin-film translucent, or spaced apart with wide grooves
- Put button frames/fills on the title menu, or explanatory text and key hints on the title screen
- Use white or light backgrounds anywhere
- Apply block game colors to UI elements (they are for gameplay only)
- Make touch buttons smaller than 52px on mobile
- Use drop shadows with pure black — always tinted
- Add competing glow colors to non-canvas elements
- Use fonts other than Inter (the Nixie score digits are artwork sprites, not a font — that is what keeps them within this rule)

## 8. Responsive Behavior

| Orientation / Size | Behavior |
|---|---|
| Desktop landscape | Canvas centered, P1/P2 panels on sides, controls below or keyboard |
| Portrait mobile | Single play switches to a dedicated portrait layout (420×740 logical view: board + Next panel composed for one player, board at full scale, bottom-anchored); title and options also switch to dedicated portrait compositions in the same 420×740 view (Issue #85); the result also uses a dedicated portrait composition in the same 420×740 view — heading / score / buttons spread over the full height (Issue #97) — presented since Issue #150 as an overlay (dim over the frozen final board; the result scene owns no background layer of its own, and the board beneath it is the background) rather than as a separate screen over the stage backdrop; a versus result keeps the landscape composition over both boards, because the overlay follows the base game screen; versus keeps the landscape 800×650 view letterboxed (Issue #75) |
| Landscape mobile | Canvas on one side, controls on the other side |

- The logical view size depends on the layout mode: 800×650 in landscape, and 420×740 when a portrait window is showing single play, the title screen, the options screen or the result screen (`layoutModeForScene` / `viewSizeForMode` in `src/scenes/layout.ts`). Versus keeps the 800×650 landscape view even in a portrait window. Layout is recomputed on every resize with no state kept, so title / options / result follow window-shape changes immediately, independently per scene. Since Issue #150 the result is an overlay, so while it is shown the view size and layout mode are decided by the base game screen underneath it (`layoutSceneKeyForResult` in `src/scenes/resultOverlay.ts`): a single-play result behaves exactly as the single screen above, and a versus result stays at the versus landscape view.
- Canvas scaling is done in JavaScript, not CSS: `refreshLayout()` in `src/main.ts` — run on window `resize` and on scene changes — fits the current view into the window while preserving its aspect ratio (800:650 or 420:740), resizes the renderer (`app.renderer.resize(displayW, displayH)`), scales the stage (`app.stage.scale.set(displayW / viewW)`), and writes the display size to the canvas element's style width/height. No CSS `max-width` rule or media query scales the canvas.
- Touch buttons shrink from 64px to 52px on mobile
- The Nixie score unit stays in the band above the board in both orientations, fit-scaled to the band (portrait 1.0, landscape ≈0.929)

## 9. Agent Prompt Guide

When building new UI elements for amanuma:

- **Background**: Photorealistic environment plate in-canvas (never pitch black); `#0f0f1a` is the page colour and the grade the plates are matched to
- **Plates**: `env-room.jpg` / `beaker.jpg` / `caustics.jpg` in `src/assets/`; align the beaker via `BEAKER_INNER` in `plates.ts`, feather its edges, and always keep a null-fallback so the game works without plates
- **Blocks**: Translucent glass textures from `glassBlock.ts` — see-through body, dark embossed numbers, 1.5 px gaps; never flat opaque Graphics blocks
- **Score display**: Nixie-tube artwork sprites from `src/assets/nixie.ts` (digits / `+` / `:` on a walnut + brass plinth, generated on black → luminance-to-alpha, plinth feathered like the beaker plate); never font numerals or a glass panel for the primary display — plain Inter text is the fallback only when a texture is missing
- **Effects**: Photographic artwork sprites from `src/assets/effects.ts` (cracks / glow / bubbles / droplets / condensation, generated on black → luminance-to-alpha; moonlight rays are webp light shafts reused from another project of kako's own); never vector crack strokes, layered glow circles or ring-and-dot bubbles. Bubbles stay underwater (pop at the surface); water entry throws droplets above the surface, never bubbles; cracks stay clipped inside the clearing block's silhouette (drawn extent included); condensation stays inside the beaker silhouette (drawn extent included), mostly on the front glass over the water — small, faint and never overlapping there — and on the glass margins and the band above the waterline elsewhere; moonlight rays are background-only and run on their own clock
- **Motion**: Springs and sine drift on drawn positions only; clears are crumble → glowing gas → rising bubbles
- **Title screen**: Full-bleed plate, two-tier logo with waterline motif, plain text menu (no button frames), minimal explanatory text
- **Primary accent**: `#7c3aed` (violet) for borders, glows, active states
- **Secondary accent**: `#06b6d4` (cyan) for highlights, secondary indicators
- **Glass buttons**: Semi-transparent gradient bg, blur(8px), violet border, 8px radius — HTML shell only
- **Canvas border**: none — the game canvas has no border, frame or glow; the scene artwork is full-bleed
- **Touch targets**: 64px desktop / 52px mobile, never below 48px
- **Player colors**: P1 = `#10b981`, P2 = `#f59e0b` — use consistently
- **Block colors**: Rose, coral, gold, mint, sky, purple, magenta — gameplay only
- **Transitions**: `0.15s ease` on all interactive elements
- **Font**: Inter everywhere, loaded from Google Fonts
- **Framework**: Vanilla CSS for HTML UI; PixiJS for canvas rendering
