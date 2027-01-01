// Replay Studio borrows Rewind's recording and the street's one WebGL context. The editor
// has its own cursor. The replay under it stays paused, even while the clip plays.
import { ClipCamera } from "./clip-camera.js";
import { shotAt } from "./clip-edit.js";
import { ClipEditor } from "./clip-editor.js";
import { clipPictureAt, clipSize, drawClipPicture } from "./clip-picture.js";

export class ReplayStudio {
  constructor({ lab, view, overlays, perception, place, mapCredits, onExit }) {
    Object.assign(this, { lab, view, overlays, perception, onExit });
    lab.timeline.let();
    this.saved = {
      recording: lab.recorder.recordingId,
      index: Number(lab.slider.value),
      elapsed: lab.replayElapsed,
      alpha: lab.replayAlpha,
      candidate: lab.branchCandidate.value,
      playing: lab.playing,
      overlays: overlays.root.visible,
      perception: perception.group.visible,
      viewport: view.viewport,
      width: view.canvas.width,
      height: view.canvas.height,
    };
    const { trace, zero, moments } = lab.timeline;
    this.recording = { trace, units: lab.timeline.units(), mapCredits };
    this.editor = new ClipEditor({
      trace,
      units: this.recording.units,
      recorder: lab.recorder,
      zero,
      moments,
      place,
      time: lab.replayTime,
      onExit: () => this.exit(),
      onExport: () => this.export(),
      onCancel: () => this.cancel(),
    });
    this.camera = new ClipCamera(view, lab.recorder.frames);
    lab.pausePlayback();
    overlays.setVisible(false);
    perception.group.visible = false;
  }

  // Retain the original shape through resizes. Export at the codec's full resolution,
  // even if adaptive graphics had reduced the drawing buffer during the live drive.
  size(edge) {
    const { width, height } = this.saved;
    const { aspect } = this.editor.edit;
    if (aspect !== "original") return clipSize(edge, edge, aspect);
    const scale = edge / Math.max(width, height);
    return clipSize(Math.round(width * scale), Math.round(height * scale), aspect);
  }

  viewport({ width, height }) {
    const { view } = this;
    const ratio = view.renderer.getPixelRatio();
    view.setViewport(Math.ceil(width / ratio), Math.ceil(height / ratio));
    this.crop = width / height;
    this.previous = null;
  }

  frameShape() {
    const { saved, editor } = this;
    if (this.job || this.aspect === editor.edit.aspect) return;
    this.aspect = editor.edit.aspect;
    const size = this.size(Math.min(1280, Math.max(saved.width, saved.height)));
    this.viewport(size);
    editor.preview.width = size.width;
    editor.preview.height = size.height;
    editor.guides.resize();
  }

  // A pending encode can outlast several animation frames. Keep the street still until the
  // encoder requests another picture. The paused preview only needs a draw after an edit.
  get idle() {
    if (!this.lab.reviewing || this.saved.recording !== this.lab.recorder.recordingId) return false;
    if (this.job) return !this.request;
    const { editor } = this;
    return !editor.playing && !editor.pendingPaint;
  }

  update(now) {
    const { lab, editor } = this;
    if (!lab.reviewing || this.saved.recording !== lab.recorder.recordingId) return this.exit(false);
    this.frameShape();
    editor.tick(now);
    const time = this.request?.time ?? (this.job ? lab.replayTime : editor.time);
    if (time !== lab.replayTime) lab.showTime(time);
    const shot = shotAt(editor.edit, time);
    const last = this.previous;
    this.cut =
      !last ||
      last.index !== shot.index ||
      last.camera !== shot.camera ||
      time <= last.time ||
      time - last.time > 0.25 ||
      (!this.request && !editor.playing);
    if (this.cut) this.view.tuneShadows();
    this.previous = { index: shot.index, camera: shot.camera, time };
    // During continuous preview the mirrors take turns, just as they do on the road.
    this.camera.apply(shot, this.crop, time, this.cut || !!this.job);
  }

  // Copy pixels in the same task as view.render(), before WebGL gives the buffer back.
  capture() {
    const { editor, view, request } = this;
    if (request) {
      this.request = null;
      try {
        request.paint(view.canvas);
        request.resolve();
      } catch (error) {
        request.reject(error);
      }
    } else if (!this.job) {
      const picture = clipPictureAt(editor.edit, editor.time, this.recording);
      drawClipPicture(editor.preview.getContext("2d", { alpha: false }), view.canvas, picture);
      // A pause at the very same time still needs both mirrors for Save frame.
      editor.painted(view.mode !== "driver" || this.cut);
    }
  }

  async export() {
    if (this.job) return;
    const { editor } = this;
    const job = new AbortController();
    this.job = job;
    editor.startExport();
    try {
      const { exportClip } = await import("./clip-export.js");
      const result = await exportClip({
        edit: editor.edit,
        ...this.size(1280),
        recording: this.recording,
        signal: job.signal,
        onProgress: (frame, canvas) => {
          if (frame.done === 0) this.viewport(frame);
          editor.progress(frame, canvas);
        },
        render: (time, paint) =>
          new Promise((resolve, reject) => {
            this.request = { time, paint, resolve, reject };
          }),
      });
      if (!job.signal.aborted) editor.ready(result);
    } catch (error) {
      if (!job.signal.aborted) editor.failed(error);
    }
  }

  cancel() {
    if (!this.job) return;
    this.job.abort();
    this.request?.reject(this.job.signal.reason);
    this.request = this.job = null;
    this.aspect = null;
    this.editor.drawn = null;
    this.editor.syncStill();
    this.editor.endExport();
  }

  exit(restore = true) {
    const { lab, saved, view, editor } = this;
    if (!editor) return;
    this.cancel();
    editor.destroy();
    this.editor = null;
    this.camera.restore();
    view.setViewport(saved.viewport?.width, saved.viewport?.height);
    view.tuneShadows();
    this.overlays.setVisible(saved.overlays);
    this.perception.group.visible = saved.perception;
    this.onExit();
    if (!restore || !lab.reviewing || lab.recorder.recordingId !== saved.recording) return;
    // Duplicate timestamps are possible at the finish. Put back the exact checkpoint and
    // fractional time, including its decision and weather, without replaying a single live tick.
    lab.seek(saved.index);
    lab.branchCandidate.value = saved.candidate;
    lab.replayElapsed = saved.elapsed;
    lab.replayAlpha = saved.alpha;
    lab.showReplayTime();
    if (saved.playing) lab.togglePlayback();
    lab.studio.focus({ preventScroll: true });
  }
}
