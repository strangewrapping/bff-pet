/**
 * @bff-pet/pet-renderer pixel-crisp Canvas 2D sprite renderer.
 * Pure ESM, zero external dependencies, zero Node IO, zero DOM hard bindings.
 * Preserves Option D 1:1 nearest-neighbor crispness with anchor-pivoted horizontal flipping.
 */

import { computeDrawGeometry } from "./atlas.js";

function assertRenderCtx(ctx) {
  if (!ctx || typeof ctx !== "object" ||
      typeof ctx.save !== "function" || typeof ctx.restore !== "function" ||
      typeof ctx.drawImage !== "function" || typeof ctx.translate !== "function" ||
      typeof ctx.scale !== "function") {
    throw new TypeError("ctx must implement save, restore, drawImage, translate, and scale");
  }
}

function assertSourceImage(sourceImage) {
  if (!sourceImage || typeof sourceImage !== "object") {
    throw new TypeError("sourceImage must be a non-null image-like object");
  }
}

/**
 * Create a pixel-crisp sprite sheet renderer (nearest-neighbor, zero extra outline).
 * @returns {Readonly<{ render: Function }>}
 */
export function createSpriteRenderer() {
  return Object.freeze({
    /**
     * Draw one sprite frame aligned to its foot anchor with crisp integer scaling.
     * @param {object} ctx Canvas 2D-compatible rendering context
     * @param {object} sourceImage Loaded sprite sheet image/canvas
     * @param {Readonly<object>} atlas Parsed SpriteAtlas
     * @param {number} frameIndex Frame index inside the atlas
     * @param {{ x?: number, y?: number, scale?: number, facing?: "right"|"left" }} [params]
     * @returns {Readonly<object>} Computed draw geometry including headAnchor
     */
    render(ctx, sourceImage, atlas, frameIndex, params) {
      assertRenderCtx(ctx);
      assertSourceImage(sourceImage);
      const geo = computeDrawGeometry(atlas, frameIndex, params);
      ctx.save();
      try {
        // Nearest-neighbor keeps Option D 1px contour crisp with zero blur or extra outline.
        ctx.imageSmoothingEnabled = false;
        if (geo.flipX) {
          ctx.translate(geo.anchorWorldX, geo.anchorWorldY);
          ctx.scale(-1, 1);
          ctx.drawImage(
            sourceImage,
            geo.srcX, geo.srcY, geo.srcW, geo.srcH,
            geo.localDrawX, geo.localDrawY, geo.drawW, geo.drawH
          );
        } else {
          ctx.drawImage(
            sourceImage,
            geo.srcX, geo.srcY, geo.srcW, geo.srcH,
            geo.drawX, geo.drawY, geo.drawW, geo.drawH
          );
        }
      } finally {
        ctx.restore();
      }
      return geo;
    }
  });
}
