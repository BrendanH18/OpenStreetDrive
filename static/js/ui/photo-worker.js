// Encodes the pictures photo mode saves, one message each (ui/photo-encoder.js). It encodes one dot first and
// says whether that worked, so that a browser where a worker cannot do this never gives it a photo.

async function encode(picture, type, quality) {
  const canvas = new OffscreenCanvas(picture.width, picture.height);
  canvas.getContext("bitmaprenderer").transferFromImageBitmap(picture);
  return canvas.convertToBlob({ type, quality });
}

addEventListener("message", async ({ data: { id, picture, type, quality } }) => {
  postMessage({ id, blob: await encode(picture, type, quality).catch(() => null) });
});

createImageBitmap(new ImageData(1, 1))
  .then((dot) => encode(dot, "image/png"))
  .then(
    (blob) => postMessage({ ready: blob.size > 0 }),
    () => postMessage({ ready: false }),
  );
