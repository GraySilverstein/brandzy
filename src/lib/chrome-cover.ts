/**
 * Cover-fit UV math for the liquid-chrome displacement shader.
 *
 * Maps the fullscreen 0..1 UV range onto the largest centered sub-rectangle
 * of the texture that covers the viewport without distortion, so the metal
 * never stretches regardless of viewport aspect ratio.
 */
export interface CoverUV {
  /** UV span to sample (<= 1 on the cropped axis). */
  scaleX: number;
  scaleY: number;
  /** UV offset of the sampled sub-rectangle. */
  offsetX: number;
  offsetY: number;
}

export function coverUV(
  imageWidth: number,
  imageHeight: number,
  viewportWidth: number,
  viewportHeight: number
): CoverUV {
  const iw = Math.max(1, imageWidth);
  const ih = Math.max(1, imageHeight);
  const vw = Math.max(1, viewportWidth);
  const vh = Math.max(1, viewportHeight);

  const imageAspect = iw / ih;
  const viewportAspect = vw / vh;

  if (viewportAspect > imageAspect) {
    // Viewport wider than image: crop vertically.
    const scaleY = imageAspect / viewportAspect;
    return { scaleX: 1, scaleY, offsetX: 0, offsetY: (1 - scaleY) / 2 };
  }
  // Viewport taller than image: crop horizontally.
  const scaleX = viewportAspect / imageAspect;
  return { scaleX, scaleY: 1, offsetX: (1 - scaleX) / 2, offsetY: 0 };
}
