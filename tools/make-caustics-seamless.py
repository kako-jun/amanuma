#!/usr/bin/env python3
"""Make src/assets/caustics.jpg tile seamlessly (Issue #104).

The caustics texture is drawn as a repeating TilingSprite overlay
(src/scenes/effects/BeakerPlate.ts), but the source image does not tile:
its left/right and top/bottom edges disagree (grayscale wrap discontinuity
wrapX = 22.75 / wrapY = 22.70 vs. interior neighbour differences of
~3.8 / 4.1), which shows up as a visible step where the repeat wraps.

Method: band-limited periodic cross-fade plus a global tone restore.

1. Blend the image with copies of itself shifted by (Sx, Sy) pixels.
   The shifted copies carry weight 1 exactly at the wrap seam, falling
   off with a cos^2 curve to 0 at BAND_PX from the seam; outside the band
   the photo is untouched. At the seam the output therefore comes
   entirely from a shifted copy, whose values on both sides of the
   boundary are neighbouring pixels of the original photo, so the wrap
   is exactly as continuous as the image interior. The shifted copies'
   own wrap discontinuities sit at distance S from the seam, where
   their weight is 0 (S is kept >= BAND_PX).
2. The shifts are chosen per axis as the ones whose seam line (the
   neighbour pair the wrap lands on) has the smallest mean absolute
   difference in the source, so the residual wrap step is minimal.
   (A plain half-tile shift lands the vertical wrap on a row pair whose
   difference is ~5.9, noticeably above the interior average.)
3. Blending shifts the overall brightness/contrast, so a single global
   affine map restores the source's grayscale mean and std. An affine
   map is pointwise, so it cannot reopen the seam (wrap differences
   simply scale by the same factor as interior differences).

Usage:
    python3 tools/make-caustics-seamless.py

Reads src/assets/caustics.jpg, prints seam metrics before and after, and
overwrites it in place as JPEG quality 92. Requires: Pillow, numpy.
"""

from pathlib import Path

import numpy as np
from PIL import Image

ASSET = Path(__file__).resolve().parent.parent / "src" / "assets" / "caustics.jpg"
BAND_PX = 128


def seam_metrics(gray: np.ndarray) -> dict:
    """Wrap discontinuities vs. interior neighbour differences (grayscale)."""
    wrap_x = float(np.mean(np.abs(gray[:, -1] - gray[:, 0])))
    wrap_y = float(np.mean(np.abs(gray[-1, :] - gray[0, :])))
    interior_x = float(np.mean(np.abs(np.diff(gray, axis=1))))
    interior_y = float(np.mean(np.abs(np.diff(gray, axis=0))))
    return {
        "wrapX": wrap_x,
        "wrapY": wrap_y,
        "interiorX": interior_x,
        "interiorY": interior_y,
        "mean": float(np.mean(gray)),
        "std": float(np.std(gray)),
    }


def print_metrics(label: str, m: dict) -> None:
    print(
        f"{label}: wrapX={m['wrapX']:.2f} wrapY={m['wrapY']:.2f} "
        f"interiorX={m['interiorX']:.2f} interiorY={m['interiorY']:.2f} "
        f"mean={m['mean']:.2f} std={m['std']:.2f}"
    )


def best_shift(pair_diffs: np.ndarray, band: int) -> int:
    """Shift S in [band, N-band] minimising the seam-line difference.

    pair_diffs[i] is the mean |difference| between lines i and i+1; a shift
    of S lands the wrap on the pair (S-1, S), i.e. pair_diffs[S-1].
    """
    window = pair_diffs[band - 1 : len(pair_diffs) - band + 1]
    return int(np.argmin(window)) + band


def make_seamless(rgb: np.ndarray, gray: np.ndarray) -> np.ndarray:
    h, w, _ = rgb.shape
    col_diffs = np.mean(np.abs(np.diff(gray, axis=1)), axis=0)
    row_diffs = np.mean(np.abs(np.diff(gray, axis=0)), axis=1)
    shift_x = best_shift(col_diffs, BAND_PX)
    shift_y = best_shift(row_diffs, BAND_PX)

    shifted_x = np.roll(rgb, shift_x, axis=1)   # base(x - Sx mod W, y)
    shifted_y = np.roll(rgb, shift_y, axis=0)   # base(x, y - Sy mod H)
    shifted_xy = np.roll(shifted_x, shift_y, axis=0)

    # Weight of the shifted copies: 1 at the seam, cos^2 falloff to 0 at
    # BAND_PX from it, 0 elsewhere. d[i] = distance from index i to the seam.
    dist_x = np.minimum(np.arange(w), w - np.arange(w)).astype(np.float64)
    dist_y = np.minimum(np.arange(h), h - np.arange(h)).astype(np.float64)
    ax = np.where(dist_x < BAND_PX, np.cos(0.5 * np.pi * dist_x / BAND_PX) ** 2, 0.0)
    ay = np.where(dist_y < BAND_PX, np.cos(0.5 * np.pi * dist_y / BAND_PX) ** 2, 0.0)
    ax = ax[None, :, None]  # broadcast over (H, W, C)
    ay = ay[:, None, None]

    out = (
        rgb * (1.0 - ax) * (1.0 - ay)
        + shifted_x * ax * (1.0 - ay)
        + shifted_y * (1.0 - ax) * ay
        + shifted_xy * ax * ay
    )

    # Global affine restore of the source's grayscale mean/std. The same
    # scale/offset is applied to every channel, so the grayscale of the
    # result is exactly s * (grayscale of the blend) + t before clipping.
    blended_gray = np.asarray(
        Image.fromarray(np.clip(np.rint(out), 0, 255).astype(np.uint8)).convert("L"),
        dtype=np.float64,
    )
    scale = float(np.std(gray) / np.std(blended_gray))
    offset = float(np.mean(gray) - scale * np.mean(blended_gray))
    return out * scale + offset


def main() -> None:
    img = Image.open(ASSET).convert("RGB")
    rgb = np.asarray(img, dtype=np.float64)
    gray_before = np.asarray(img.convert("L"), dtype=np.float64)
    print_metrics("before", seam_metrics(gray_before))

    out = make_seamless(rgb, gray_before)
    out_u8 = np.clip(np.rint(out), 0, 255).astype(np.uint8)
    Image.fromarray(out_u8, mode="RGB").save(ASSET, format="JPEG", quality=92)

    # Re-read the saved JPEG so the "after" metrics reflect the actual asset.
    saved_gray = np.asarray(Image.open(ASSET).convert("L"), dtype=np.float64)
    print_metrics("after ", seam_metrics(saved_gray))


if __name__ == "__main__":
    main()
