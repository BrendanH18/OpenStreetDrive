// Edit the recording in source seconds. Only playback and the length of the finished film
// depend on the speed choice. No edits are written to a checkpoint.
import { selectInput, actionButton, h, clamp, setText } from "../common.js";
import { choiceGroup } from "./choice-group.js";
import { CLIP_CAMERAS } from "./clip-camera.js";
import { clipCaptions } from "./clip-captions.js";
import { clipDrafts } from "./clip-drafts.js";
import {
  canAutoEdit,
  canSplit,
  createEdit,
  edgeTime,
  joinShot,
  MAX_CLIP_SECONDS,
  MAX_SHOTS,
  MIN_SHOT_SECONDS,
  setCameraAt,
  shotAt,
  splitShot,
  trimEdit,
} from "./clip-edit.js";
import { clipGuides } from "./clip-guides.js";
import { clipIcon } from "./clip-icons.js";
import { clipMoments } from "./clip-moments.js";
import { SEQUENCES, sequenceEdit } from "./clip-sequences.js";
import { ClipTimeline, clipTime } from "./clip-timeline.js";
import { downloadBlob } from "./export.js";
import { sectionTabs } from "./library-tabs.js";
import { momentAt } from "./replay-moments.js";

const seconds = (t) => `${Number(t.toFixed(2))} s`;
const button = (icon, name, onclick, style = "") =>
  h("button", { type: "button", class: `button ${style}`, onclick }, clipIcon(icon), name);
const iconButton = (icon, name, onclick) =>
  actionButton(clipIcon(icon), onclick, { class: "icon-button", "aria-label": name, "data-tip": true });
function choices(name, options, onchange) {
  return selectInput({ "aria-label": name, onchange: (e) => onchange(e.target.value) }, Object.entries(options));
}

export class ClipEditor {
  constructor({ trace, zero, moments, time, place, recorder, units, onExit, onExport, onCancel }) {
    this.first = trace[0].t;
    this.last = trace.at(-1).t;
    this.zero = zero;
    this.moments = moments;
    this.edit = { ...createEdit(this.first, this.last, time), aspect: "original", caption: "", telemetry: "off" };
    this.time = time;
    this.past = [];
    this.future = [];
    this.loop = false;
    this.timeline = new ClipTimeline({
      first: this.first,
      last: this.last,
      zero,
      trace,
      units,
      moments,
      onSeek: (t) => this.seek(t),
      onTrim: (edge, t) => this.trim(edge, t, this.timeline.drag),
    });
    this.preview = h("canvas", { class: "studio-preview", role: "img", "aria-label": "Clip preview" });
    this.guides = clipGuides(this.preview);
    this.drafts = clipDrafts({ editor: this, recorder });
    this.markers = clipMoments(this);
    this.expand = iconButton("expand", "Expand preview", () => this.toggleSize());
    this.timeLabel = h("b");
    this.inOut = h("span", { class: "studio-range" });
    this.duration = h("span", { class: "studio-length" });
    this.frameLength = h("span", { class: "studio-frame-length" });
    this.detail = h("span", { class: "studio-moment" });
    this.shots = h("div", { class: "studio-shots", role: "group", "aria-label": "Go to shot" });
    this.undo = iconButton("undo", "Undo edit", () => this.history(this.past, this.future));
    this.redo = iconButton("redo", "Redo edit", () => this.history(this.future, this.past));
    this.save = button("download", "Export", onExport, "primary studio-export");
    this.save.setAttribute("aria-label", "Export clip");
    this.play = iconButton("play", "Play clip", () => this.toggle());
    this.repeat = iconButton("loop", "Loop preview", () => {
      this.loop = !this.loop;
      this.repeat.setAttribute("aria-pressed", String(this.loop));
    });
    this.repeat.setAttribute("aria-pressed", "false");
    this.rate = choices("Playback and export speed", { 1: "1×", 0.5: "½×" }, (value) =>
      this.change({ ...this.edit, rate: Number(value) }),
    );
    this.start = button("in", "Set in", () => this.trim("from", this.time), "quiet");
    this.end = button("out", "Set out", () => this.trim("to", this.time), "quiet");
    this.split = button("split", "Split", () => this.change(splitShot(this.edit, this.time)));
    this.join = button("join", "Join", () => this.change(joinShot(this.edit, this.time)));
    this.sequence = selectInput({ "aria-label": "Auto cut style" }, Object.entries(SEQUENCES));
    this.auto = button("auto", "Auto cut", () =>
      this.change(sequenceEdit(this.edit, this.sequence.value), this.edit.from),
    );
    this.auto.setAttribute("data-tip", "Replace shots and their captions using this style");
    this.camera = choices("Shot camera", CLIP_CAMERAS, (camera) =>
      this.change(setCameraAt(this.edit, this.time, camera)),
    );
    this.shotLabel = h("h3");
    this.aspect = choices(
      "Frame shape",
      { original: "Original", wide: "16∶9", square: "1∶1", portrait: "9∶16" },
      (aspect) => this.change({ ...this.edit, aspect }),
    );
    this.telemetry = choices("Speed display", { off: "Off", speed: "Speed", trace: "Speed + graph" }, (telemetry) =>
      this.change({ ...this.edit, telemetry }),
    );
    this.captions = clipCaptions(this);
    this.still = button("download", "Save frame as PNG", () => this.saveStill());
    this.stillStatus = h("span", { class: "studio-note", role: "status" });
    this.hint = h("p", { class: "studio-hint" });
    this.here = button("in", "Select around playhead", () =>
      this.change({ ...this.edit, ...createEdit(this.first, this.last, this.time), rate: this.edit.rate }),
    );
    const header = h(
      "header",
      { class: "studio-top" },
      clipIcon("studio"),
      h("h2", { id: "studio-title" }, "Replay Studio"),
      h("span", { class: "studio-place" }, place),
      this.undo,
      this.redo,
      this.duration,
      this.save,
      iconButton("close", "Close Replay Studio", onExit),
    );
    const deck = h(
      "div",
      { class: "studio-deck" },
      h(
        "div",
        { class: "studio-transport" },
        this.play,
        this.repeat,
        this.rate,
        this.timeline.navigation,
        h("div", { class: "studio-clock" }, this.timeLabel, this.detail),
        this.inOut,
        this.start,
        this.end,
      ),
      h("div", { class: "studio-ruler" }, this.timeline.el, this.timeline.zoom),
      this.shots,
    );
    const shots = [
      h("div", { class: "studio-heading" }, this.shotLabel, this.frameLength),
      this.camera,
      h("div", { class: "studio-actions" }, this.split, this.join),
      this.here,
      this.hint,
      h("div", { class: "studio-auto" }, h("div", { class: "field" }, this.sequence), this.auto),
      this.markers.el,
    ];
    const frame = [
      h("div", { class: "field" }, "Frame shape", this.aspect),
      this.guides.control,
      h("div", { class: "field" }, "Speed display", this.telemetry),
      this.captions.fields,
      this.captions.download,
      this.still,
      this.stillStatus,
      h(
        "p",
        { class: "studio-note" },
        `Choose up to ${MAX_CLIP_SECONDS} seconds. Clips are silent and made on this device.`,
      ),
    ];
    const tools = sectionTabs(
      [
        { id: "shots", title: "Shots", content: shots },
        { id: "frame", title: "Frame", content: frame },
        { id: "drafts", title: "Drafts", content: this.drafts.el },
      ],
      "studio",
      "Clip tools",
    );
    const inspector = h("section", { class: "studio-tools", "aria-label": "Edit clip" }, tools.bar, tools.panels);
    this.panel = h(
      "div",
      { class: "studio-panel" },
      header,
      h("div", { class: "studio-screen" }, this.preview, this.guides.overlay, this.expand),
      deck,
      inspector,
    );
    choiceGroup(this.camera, { kind: "studio-cameras", describe: (o) => ({ picture: clipIcon(o.value) }) });
    choiceGroup(this.rate);
    choiceGroup(this.aspect);
    choiceGroup(this.telemetry);
    this.delivery = h("section", { class: "studio-delivery", hidden: true, "aria-label": "Clip export" });
    this.dialog = h(
      "dialog",
      {
        class: "studio",
        "aria-labelledby": "studio-title",
        oncancel: (ev) => {
          ev.preventDefault();
          if (!this.delivery.hidden) onCancel();
          else if (this.expanded) this.toggleSize();
          else onExit();
        },
        onclose: onExit,
        onkeydown: (e) => this.key(e),
      },
      this.panel,
      this.delivery,
    );
    this.onCancel = onCancel;
    document.body.append(this.dialog);
    this.refresh();
    this.dialog.showModal();
    this.sizes = globalThis.ResizeObserver && new ResizeObserver(() => this.revealShot());
    this.sizes?.observe(this.shots);
    this.play.focus({ preventScroll: true });
  }

  toggleSize() {
    this.expanded = !this.expanded;
    this.panel.classList.toggle("studio-expanded", this.expanded);
    this.expand.replaceChildren(clipIcon(this.expanded ? "shrink" : "expand"));
    this.expand.setAttribute("aria-label", this.expanded ? "Shrink preview" : "Expand preview");
  }

  // A seek or an edit can be a frame ahead of the street, especially in software WebGL.
  // Offer the still only after the paused preview has caught up.
  get pendingPaint() {
    return this.drawn !== this.edit || this.drawnTime !== this.time;
  }

  painted(exact = true) {
    this.drawn = exact ? this.edit : null;
    this.drawnTime = this.time;
    this.syncStill();
  }

  syncStill() {
    const disabled = String(!!(this.playing || this.pendingPaint || this.savingStill));
    if (this.still.getAttribute("aria-disabled") !== disabled) this.still.setAttribute("aria-disabled", disabled);
  }

  saveStill() {
    if (this.still.getAttribute("aria-disabled") === "true") return;
    const ms = Math.round((this.time - this.zero) * 1000);
    this.savingStill = true;
    this.syncStill();
    this.stillStatus.textContent = "Saving frame…";
    const done = (blob) => {
      this.savingStill = false;
      if (!this.dialog.isConnected) return;
      if (blob) downloadBlob(`OpenStreetDrive-${ms}.png`, blob);
      this.stillStatus.textContent = blob ? "Frame saved" : "Couldn’t save this frame.";
      this.syncStill();
    };
    try {
      this.preview.toBlob(done);
    } catch {
      done(null);
    }
  }

  // A drag is one edit. Recompute it against the starting cuts so reversing the drag also
  // restores any shots that briefly fell outside the selection.
  trim(edge, t, group = null) {
    const source = group && group === this.group?.key ? this.past.at(-1).edit : this.edit;
    const next = trimEdit(source, edge, t, this.first, this.last);
    this.change(next, edgeTime(next, edge), group);
  }

  snapshot() {
    return { edit: this.edit, time: this.time };
  }

  change(edit, time = this.time, group = null) {
    if (this.timeline.drag && group !== this.timeline.drag) this.timeline.release();
    if (edit !== this.edit) {
      if (!group || this.group?.key !== group) {
        this.past.push(this.snapshot());
        const oldest = this.past.length > 50 ? this.past.shift() : null;
        this.group = group && { key: group, oldest, future: this.future };
        this.future = [];
      } else if (this.past.at(-1).edit === edit) {
        this.past.pop();
        if (this.group.oldest) this.past.unshift(this.group.oldest);
        this.future = this.group.future;
        this.group = null;
      }
      this.edit = edit;
    }
    this.seek(time);
  }

  history(from, to) {
    if (!from.length) return;
    // Undo can remove the cut that a pointer is still holding.
    this.timeline.release();
    this.group = null;
    to.push(this.snapshot());
    const { edit, time } = from.pop();
    this.edit = edit;
    this.seek(time);
  }

  seek(time) {
    this.playing = false;
    this.time = clamp(time, this.first, this.last);
    this.refresh();
  }

  toggle() {
    if (this.playing) return this.seek(this.time);
    if (this.time < this.edit.from || this.time >= this.edit.to) this.time = this.edit.from;
    this.playing = true;
    this.previous = null;
    this.refresh();
  }

  tick(now) {
    if (!this.playing) return;
    const elapsed = this.previous === null ? 0 : Math.max(0, (now - this.previous) / 1000);
    this.previous = now;
    const { from, to, rate } = this.edit;
    this.time += Math.min(elapsed, 0.25) * rate;
    if (this.time >= to) {
      if (!this.loop || to === from) return this.seek(to);
      this.time = from + ((this.time - to) % (to - from));
    }
    this.refresh();
  }

  key(e) {
    if (e.repeat && e.key === "Enter") e.preventDefault();
    if (
      e.defaultPrevented ||
      e.isComposing ||
      e.altKey ||
      !this.delivery.hidden ||
      e.target.closest("input[type=text]")
    )
      return;
    if (this.timeline.navigateKey(e)) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      (e.shiftKey ? this.redo : this.undo).click();
    } else if (!e.ctrlKey && !e.metaKey && e.key === " " && !e.target.closest("button, input, select, summary")) {
      e.preventDefault();
      if (!e.repeat) this.toggle();
    }
  }

  showShots() {
    const { shots, to } = this.edit;
    this.shots.replaceChildren(
      ...shots.map(({ at, camera }, index) => {
        const duration = (shots[index + 1]?.at ?? to) - at;
        return h(
          "button",
          {
            type: "button",
            class: "studio-shot",
            style: { flexGrow: duration },
            "aria-label": `Shot ${index + 1}, ${CLIP_CAMERAS[camera]}, ${seconds(duration)}`,
            onclick: () => this.seek(at),
          },
          h("b", {}, String(index + 1).padStart(2, "0")),
          h("span", {}, CLIP_CAMERAS[camera]),
          h("small", {}, seconds(duration)),
        );
      }),
    );
  }

  // Keep the selected shot in reach after rotating a phone or returning from full preview.
  // Scroll only the strip, so the caption field and other controls stay put.
  revealShot() {
    if (this.shots.scrollWidth <= this.shots.clientWidth) return;
    const current = this.shots.querySelector('[aria-current="true"]');
    if (!current) return;
    const shot = current.getBoundingClientRect();
    const strip = this.shots.getBoundingClientRect();
    if (shot.left < strip.left) this.shots.scrollLeft += shot.left - strip.left;
    else if (shot.right > strip.right) this.shots.scrollLeft += shot.right - strip.right;
  }

  refresh() {
    const { edit, time } = this;
    const { from, to, rate, shots } = edit;
    const { index, camera } = shotAt(edit, time);
    const outside = time < from || time > to;
    // Updating the timeline can remove the focused cut and return focus to the document.
    const focus = document.activeElement;
    this.timeline.update(edit, time);
    this.markers.refresh();
    this.drafts.refresh();
    this.syncStill();
    this.timeLabel.textContent = clipTime(time - this.zero);
    const moment = momentAt(this.moments, time)?.label ?? "";
    setText(this.detail, moment);
    const split = canSplit(edit, time);
    const state = `${index}/${outside}/${split}/${!!this.playing}`;
    this.undo.disabled = !this.past.length;
    this.redo.disabled = !this.future.length;
    if (this.shown === edit && state === this.state) return;
    this.state = state;
    if (this.shown?.shots !== shots || this.shown?.to !== to) this.showShots();
    this.shown = edit;
    this.play.replaceChildren(clipIcon(this.playing ? "pause" : "play"));
    this.play.setAttribute("aria-label", this.playing ? "Pause clip" : "Play clip");
    this.duration.textContent = `${seconds((to - from) / rate)} · Silent`;
    this.frameLength.textContent = this.duration.textContent;
    this.inOut.textContent = `${clipTime(from - this.zero)} – ${clipTime(to - this.zero)}`;
    this.rate.value = String(rate);
    this.aspect.value = edit.aspect;
    this.telemetry.value = edit.telemetry;
    this.captions.refresh(index, outside);
    this.camera.disabled = outside;
    this.camera.value = camera;
    this.shotLabel.textContent = `Shot ${index + 1} of ${shots.length}`;
    this.split.disabled = !split;
    this.join.disabled = outside || index === 0;
    this.here.hidden = !outside;
    this.auto.disabled = !canAutoEdit(edit);
    this.hint.textContent = outside
      ? "The playhead is outside the clip."
      : shots.length === MAX_SHOTS
        ? "Join shots to make room for another cut."
        : split
          ? "Split here to switch cameras partway through."
          : `Leave ${seconds(MIN_SHOT_SECONDS)} on either side of a cut.`;
    const entered = !outside && this.shots.children[index].getAttribute("aria-current") !== "true";
    for (const [i, shot] of [...this.shots.children].entries()) {
      const active = !outside && i === index;
      shot.setAttribute("aria-current", String(active));
    }
    if (entered && !this.expanded) this.revealShot();
    // Splitting, joining or undoing can remove or disable the button that had focus.
    if (focus && (!focus.isConnected || focus.disabled || (focus === this.here && !outside))) {
      if (focus === this.undo && !this.redo.disabled) this.redo.focus();
      else if (focus === this.redo && !this.undo.disabled) this.undo.focus();
      else this.shots.children[index].focus({ preventScroll: true });
    }
  }

  startExport() {
    this.timeline.release();
    this.seek(this.time);
    this.panel.inert = true;
    this.delivery.hidden = false;
    this.status = h("h3", { role: "status" }, "Preparing clip…");
    this.progressBar = h("progress", { max: 1, "aria-label": "Frames encoded" });
    this.info = h("p", {}, "Keep this tab open while the clip is made.");
    this.back = h("button", { class: "button", onclick: this.onCancel }, "Cancel export");
    this.resultActions = h("div", { class: "studio-actions" }, this.back);
    this.delivery.replaceChildren(this.status, this.progressBar, this.info, this.resultActions);
    this.back.focus();
  }

  progress({ done, total, extension, width, height, fps }, canvas) {
    if (done === 0) {
      this.status.textContent = `Making ${extension === "webm" ? "WebM video" : "animated WebP"}`;
      // Show the encoder's own canvas. No second draw or copy, even during a long export.
      this.delivery.querySelector("canvas")?.remove();
      canvas.setAttribute("aria-hidden", "true");
      this.progressBar.before(canvas);
      this.started = performance.now();
    }
    this.progressBar.max = total;
    this.progressBar.value = done;
    const elapsed = (performance.now() - this.started) / 1000;
    let detail = `${done} / ${total} frames · ${width} × ${height} · ${fps} fps`;
    if (done >= 4 && done < total && elapsed >= 4) {
      const left = Math.ceil((elapsed * (total - done)) / done);
      detail += left >= 90 ? ` · About ${Math.round(left / 60)} min left` : ` · About ${left} s left`;
    }
    this.info.textContent = detail;
  }

  ready({ blob, extension, width, height, fps }) {
    this.url = URL.createObjectURL(blob);
    const video = extension === "webm";
    this.status.textContent = video ? "Video ready" : "Animation ready";
    const player = h(video ? "video" : "img", {
      src: this.url,
      controls: video,
      playsinline: video,
      muted: video,
      alt: !video && "Your animated clip",
      "aria-label": "Finished clip",
    });
    this.delivery.querySelector("canvas")?.remove();
    this.progressBar.replaceWith(player);
    this.info.textContent = `${width} × ${height} · ${fps} fps · ${(blob.size / 1e6).toFixed(2)} MB · Silent`;
    const save = h(
      "a",
      {
        class: "button primary",
        href: this.url,
        download: `OpenStreetDrive-${Math.round((this.edit.from - this.zero) * 1000)}.${extension}`,
      },
      clipIcon("download"),
      video ? "Download WebM" : "Download WebP",
    );
    this.resultActions.prepend(save);
    this.offerShare(blob, save.download);
    this.back.textContent = "Back to edit";
    save.focus();
  }

  // The platform decides whether it can share this file type. Download stays available.
  offerShare(blob, name) {
    if (!navigator.share || !navigator.canShare || typeof File !== "function") return;
    let files;
    try {
      files = [new File([blob], name, { type: blob.type })];
      if (!navigator.canShare({ files })) return;
    } catch {
      return;
    }
    const { status } = this;
    const share = button("share", "Share clip", async () => {
      share.disabled = true;
      try {
        await navigator.share({ files, title: this.edit.caption.trim() || "OpenStreetDrive" });
        status.textContent = "Clip shared";
      } catch (error) {
        if (error.name !== "AbortError") status.textContent = "Sharing failed. You can still download the clip.";
      } finally {
        share.disabled = false;
      }
    });
    this.back.before(share);
  }

  failed(error) {
    this.delivery.querySelector("canvas")?.remove();
    this.status.textContent = "Couldn’t make this clip";
    this.info.textContent = error.message || "Try a shorter clip.";
    this.progressBar.hidden = true;
    this.back.textContent = "Back to edit";
  }

  endExport() {
    this.delivery.hidden = true;
    const video = this.delivery.querySelector("video");
    if (video) {
      video.pause();
      video.removeAttribute("src");
      video.load();
    }
    this.delivery.replaceChildren();
    // The detached Share button still owns a File for the entire clip.
    this.resultActions = this.back = this.status = this.progressBar = this.info = null;
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
    this.panel.inert = false;
    this.save.focus({ preventScroll: true });
  }

  destroy() {
    this.drafts.remember();
    this.guides.destroy();
    this.sizes?.disconnect();
    this.timeline.destroy();
    this.dialog.close();
    this.dialog.remove();
  }
}
