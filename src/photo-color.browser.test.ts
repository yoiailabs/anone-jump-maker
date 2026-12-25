import { expect, it, vi } from "vitest";
import { loadPhotos, PHOTO_MAX_EDGE, revokePhotos } from "./photos.ts";

async function cameraPhoto() {
  const canvas = document.createElement("canvas");
  canvas.width = 3200;
  canvas.height = 200;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "rgb(150 105 85)";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const jpeg = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), "image/jpeg", .95));
  return new File([jpeg], "photo.jpg", { type: "image/jpeg" });
}

function expectTone(image: CanvasImageSource) {
  const ctx = document.createElement("canvas").getContext("2d")!;
  ctx.drawImage(image, 0, 0, 10, 10);
  const pixel = ctx.getImageData(5, 5, 1, 1).data;
  for (const [i, v] of [150, 105, 85, 255].entries()) {
    expect(Math.abs(pixel[i]! - v)).toBeLessThanOrEqual(4);
  }
}

it("uses the displayed SDR rendition for both grading and thumbnail when bitmap decoding silently loses HDR tones", async () => {
  const photo = await cameraPhoto();
  const decode = createImageBitmap.bind(window);
  // WebKit can succeed yet return a dark gain-map rendition from a blob or img.
  // Simulate that path with black pixels, keeping real canvas and JPEG decoding.
  vi.stubGlobal("createImageBitmap", (source: ImageBitmapSource, options?: ImageBitmapOptions) => {
    if (source instanceof Blob || source instanceof HTMLImageElement) {
      return decode(new ImageData(3200, 200));
    }
    return decode(source, options);
  });
  const revoke = vi.spyOn(URL, "revokeObjectURL");
  try {
    const photos = await loadPhotos([photo]);
    try {
      expect(photos).toHaveLength(1);
      const { bitmap, thumbUrl } = photos[0]!;
      expect([bitmap.width, bitmap.height]).toEqual([PHOTO_MAX_EDGE, PHOTO_MAX_EDGE / 16]);
      expectTone(bitmap);
      const thumb = new Image();
      thumb.src = thumbUrl;
      await thumb.decode();
      expectTone(thumb);
      expect(revoke).toHaveBeenCalledOnce();
      expect(revoke).not.toHaveBeenCalledWith(thumbUrl);
    } finally {
      revokePhotos(photos);
    }
  } finally {
    revoke.mockRestore();
    vi.unstubAllGlobals();
  }
});

it("still decodes the original file if the browser cannot load the temporary image URL", async () => {
  const photo = await cameraPhoto();
  const broken = URL.createObjectURL(new Blob(["invalid"]));
  const create = vi.spyOn(URL, "createObjectURL").mockReturnValueOnce(broken);
  const revoke = vi.spyOn(URL, "revokeObjectURL");
  try {
    const photos = await loadPhotos([photo]);
    try {
      expect(revoke).toHaveBeenCalledWith(broken);
      expectTone(photos[0]!.bitmap);
      expect(photos[0]!.bitmap.width).toBe(PHOTO_MAX_EDGE);
    } finally {
      revokePhotos(photos);
    }
  } finally {
    revoke.mockRestore();
    create.mockRestore();
    URL.revokeObjectURL(broken);
  }
});
