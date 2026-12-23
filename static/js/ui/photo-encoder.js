// Encodes photo mode's pictures away from the page's thread. canvas.toBlob does its work in the page's idle
// time, and a street being drawn leaves little of it, so saving took from a tenth of a second to more than one.
// A worker (photo-worker.js) is started with photo mode and encodes the same pixels without waiting for the page.
// Until it has said that it can, and in a browser where it cannot, the canvas encodes the picture itself.

export class PhotoEncoder {
  constructor({ start = startPhotoWorker } = {}) {
    this.start = start;
    this.wanted = false; // photo mode is open
    this.worker = null;
    this.ready = false;
    this.waiting = new Map(); // what to call with each picture the worker has, by its number
    this.given = 0;
  }

  open() {
    this.wanted = true;
    if (this.worker) return;
    try {
      this.worker = this.start();
    } catch {
      return;
    }
    this.worker.onmessage = ({ data }) => {
      if (data.ready) this.ready = true;
      else if (data.ready === false) this.stop();
      else this.settle(data.id, data.blob);
    };
    this.worker.onerror = (event) => {
      event?.preventDefault?.();
      this.stop();
    };
  }

  // What canvas.toBlob does: `done` gets the canvas as it is now, or null when that fails. A worker that
  // failed is not asked again, so the next picture is the canvas's own.
  toBlob(canvas, done, type, quality) {
    if (!this.ready) return canvas.toBlob(done, type, quality);
    const { worker } = this;
    const id = this.given++;
    this.waiting.set(id, done);
    createImageBitmap(canvas)
      .then((picture) => worker.postMessage({ id, picture, type, quality }, [picture]))
      .catch(() => this.settle(id, null));
  }

  settle(id, blob) {
    const done = this.waiting.get(id);
    if (!done) return;
    this.waiting.delete(id);
    if (!blob || !this.busy) this.stop();
    done(blob);
  }

  // Photo mode is left. A picture still being encoded, for the clipboard say, is finished first.
  close() {
    this.wanted = false;
    if (!this.busy) this.stop();
  }

  get busy() {
    return this.wanted || this.waiting.size > 0;
  }

  stop() {
    this.worker?.terminate();
    this.worker = null;
    this.ready = false;
    for (const id of [...this.waiting.keys()]) this.settle(id, null);
  }
}

// A worker has no import map, so it starts from the address the page's map gives its module: on a page whose
// modules come joined (jev/bundle.py), the joined script's copy, which the browser has kept.
function startPhotoWorker() {
  return new Worker(import.meta.resolve("./photo-worker.js"), { type: "module" });
}
