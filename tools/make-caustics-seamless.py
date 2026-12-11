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
   their weight is 0 for the shifts used here, and <= ~0.0002 in the
   worst boundary case (S = BAND_PX, where the discontinuity spans
   indices S-1/S and index S-1 carries weight
   cos^2(pi * 127/256) ~= 0.00015). (S is kept >= BAND_PX.)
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
    python3 tools/make-caustics-seamless.py [input] [output] [--force]

With no arguments, reads src/assets/caustics.jpg and overwrites it in
place as JPEG quality 92; [input] defaults to that asset and [output]
defaults to [input]. Seam metrics are printed before and after.

REGENERATION PRECONDITION: the input must be the ORIGINAL,
not-yet-seamless photo. The committed asset is already this script's
output, and re-processing it silently degrades it (a second blend plus
another lossy JPEG generation) while still passing every gate. To
regenerate, first restore the original pre-#104 asset from git history,
then run the script on it:

    git show <pre-#104-commit>:src/assets/caustics.jpg > /tmp/caustics-orig.jpg
    python3 tools/make-caustics-seamless.py /tmp/caustics-orig.jpg src/assets/caustics.jpg

Guard: if the input already satisfies the seamless bound
(wrapX <= 1.5 * interiorX and wrapY <= 1.5 * interiorY), the script
prints a warning and exits non-zero WITHOUT writing anything. Pass
--force to override (e.g. for tests); the result is degraded relative
to a single pass over the original.

Requires: Pillow, numpy.
"""

import argparse
import sys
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
    # result is s * (grayscale of the blend) + t, modulo the uint8
    # rounding/clipping of the round-trip used to compute blended_gray
    # (and any clipping of the final result).
    blended_gray = np.asarray(
        Image.fromarray(np.clip(np.rint(out), 0, 255).astype(np.uint8)).convert("L"),
        dtype=np.float64,
    )
    scale = float(np.std(gray) / np.std(blended_gray))
    offset = float(np.mean(gray) - scale * np.mean(blended_gray))
    return out * scale + offset


def looks_seamless(m: dict) -> bool:
    """True when the wrap discontinuities already satisfy the seamless
    bound used by the regression gate (wrap <= 1.5x interior, per axis)."""
    return m["wrapX"] <= 1.5 * m["interiorX"] and m["wrapY"] <= 1.5 * m["interiorY"]


def parse_args(argv=None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Make a caustics photo tile seamlessly (Issue #104). "
        "The input must be the original, not-yet-seamless photo; see the "
        "module docstring for the regeneration precondition."
    )
    parser.add_argument(
        "input",
        nargs="?",
        type=Path,
        default=ASSET,
        help="input image (default: src/assets/caustics.jpg)",
    )
    parser.add_argument(
        "output",
        nargs="?",
        type=Path,
        default=None,
        help="output image (default: same as input, overwritten in place)",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="process even if the input already looks seamless "
        "(degrades the asset: double blend + another lossy JPEG "
        "generation; only for tests or deliberate re-processing)",
    )
    return parser.parse_args(argv)


def main(argv=None) -> int:
    args = parse_args(argv)
    src = args.input
    dst = args.output if args.output is not None else src

    img = Image.open(src).convert("RGB")
    rgb = np.asarray(img, dtype=np.float64)
    gray_before = np.asarray(img.convert("L"), dtype=np.float64)
    before = seam_metrics(gray_before)
    print_metrics("before", before)

    if looks_seamless(before) and not args.force:
        print(
            "warning: input already looks seamless "
            f"(wrapX={before['wrapX']:.2f} <= 1.5 * interiorX="
            f"{1.5 * before['interiorX']:.2f}, wrapY={before['wrapY']:.2f} "
            f"<= 1.5 * interiorY={1.5 * before['interiorY']:.2f}); "
            "re-processing would degrade it (double blend + another lossy "
            "JPEG generation), so nothing was written. To regenerate, "
            "first restore the original pre-#104 asset from git history "
            "(see the module docstring). Pass --force to process anyway.",
            file=sys.stderr,
        )
        return 1

    out = make_seamless(rgb, gray_before)
    out_u8 = np.clip(np.rint(out), 0, 255).astype(np.uint8)
    Image.fromarray(out_u8, mode="RGB").save(dst, format="JPEG", quality=92)

    # Re-read the saved JPEG so the "after" metrics reflect the actual asset.
    saved_gray = np.asarray(Image.open(dst).convert("L"), dtype=np.float64)
    print_metrics("after ", seam_metrics(saved_gray))
    return 0


if __name__ == "__main__":
    sys.exit(main())
