/**
 * Timeline — a master clock that synchronises point-cloud video clips
 * and audio tracks for playback.
 *
 * It loads a manifest (public/media/timeline.json) describing tracks and the
 * clips placed on them (each with a `start` time in seconds). On every frame
 * the timeline advances its playhead and keeps each clip's media element seeked
 * to `playhead - clip.start`, so video and audio stay in sync. Clips are added
 * to / removed from the scene as the playhead enters / leaves their window.
 *
 * Nothing plays until media files exist and are listed in the manifest — an
 * empty manifest just runs an empty (scrubbable) timeline.
 */

const DRIFT_TOLERANCE = 0.05; // seconds of slip before we hard-correct non-master media

export class Timeline {
  /**
   * @param {{ scene: import('three').Scene, loop?: boolean, deferVideo?: boolean }} opts
   * deferVideo: video clips (the depthproj cloud) are listed but their players are
   * not created, and they stay off, until setVideoEnabled(true). Used when the
   * twin (TwinTrack.js) is the device on the stage and the cloud is optional.
   */
  constructor({ scene, loop = true, deferVideo = false }) {
    this.scene = scene;
    this.loop = loop;
    this.deferVideo = deferVideo;
    this.videoEnabled = !deferVideo;
    this._videoPlayers = null; // promise while deferred players are being created
    /** @type {Array<Clip>} */
    this.clips = [];
    this.duration = 0; // seconds; from manifest or derived from clips
    this.time = 0; // playhead, seconds
    this.playing = false;
    this.ready = false;
    this._master = null; // audio-bearing clip that drives this.time
  }

  /**
   * Load a timeline manifest. Falls back to an empty 60s timeline if the file
   * is missing or invalid, so the transport UI still works during development.
   */
  async load(manifestUrl) {
    let data;
    try {
      const res = await fetch(manifestUrl, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      data = await res.json();
    } catch (err) {
      console.warn(
        `[Timeline] No usable manifest at ${manifestUrl} — running an empty timeline. ` +
          `Add clips in public/media/timeline.json. (${err.message})`
      );
      data = { loop: true, tracks: [] };
    }

    this.loop = data.loop ?? this.loop;

    for (const track of data.tracks ?? []) {
      for (const clip of track.clips ?? []) {
        await this._addClip(track.type, clip);
      }
    }

    // Timeline length matches the clips: the end of the last clip (max start +
    // duration). A manifest-provided `duration` is only used when there are no
    // clips, then a default keeps an empty timeline scrubbable. Clips whose
    // duration is read async (no explicit value) grow this in _addClip's
    // loadedmetadata handler.
    const clipsEnd = this.clips.reduce((m, c) => Math.max(m, c.start + (c.duration || 0)), 0);
    this.duration = clipsEnd || data.duration || 60;

    this.ready = true;
    this._syncClips();
    return this;
  }

  async _addClip(type, clip) {
    /** @typedef {{ type:string, src:string, start:number, duration:number,
     *   name:string, media:HTMLMediaElement|null, player:any, active:boolean }} Clip */
    const entry = {
      type,
      src: clip.src,
      start: clip.start ?? 0,
      duration: clip.duration ?? 0,
      name: clip.name ?? clip.src,
      media: null,
      player: null,
      active: false,
    };

    if (type === 'video' && this.deferVideo) {
      entry.spec = clip; // player created by setVideoEnabled(true)
    } else if (type === 'video') {
      await this._createPlayer(entry, clip);
    } else if (type === 'audio') {
      const audio = document.createElement('audio');
      audio.src = clip.src;
      audio.preload = 'auto';
      entry.media = audio;
    } else {
      console.warn(`[Timeline] Unknown track type "${type}" — skipping ${entry.src}`);
      return;
    }

    // If the manifest didn't specify a duration, learn it from the media so the
    // clip's active window and the overall timeline length are correct.
    if (entry.media && !entry.duration) {
      entry.media.addEventListener('loadedmetadata', () => {
        entry.duration = entry.media.duration || 0;
        this.duration = Math.max(this.duration, entry.start + entry.duration);
      });
    }

    if (!this._master && entry.type === 'audio') {
      this._master = entry; // audio track is fallback master if no external clip
    }
    this.clips.push(entry);
  }

  async _createPlayer(entry, clip) {
    // Every video clip is a volfuse "depthproj" point cloud. Lazy import so the
    // player is only fetched when the cloud is first used.
    const { createDepthProjPlayer } = await import('./DepthProjScene.js');
    entry.player = await createDepthProjPlayer(this.scene, clip.src, {
      autoplay: false, loop: false, autoAdd: false,
    });
    entry.media = entry.player.video;
  }

  /**
   * Switch the video clips (the depthproj cloud) on or off. With deferVideo the
   * players are created the first time this is switched on.
   */
  async setVideoEnabled(on) {
    if (on && this.deferVideo) {
      this._videoPlayers ??= Promise.all(
        this.clips
          .filter((c) => c.type === 'video' && c.spec && !c.player)
          .map((c) => this._createPlayer(c, c.spec))
      );
      await this._videoPlayers;
    }
    this.videoEnabled = !!on;
    this._syncClips(true);
  }

  /**
   * Register an existing HTMLMediaElement (e.g. a VideoScreen's <video>) as a
   * timeline clip so it is driven by the same play/pause/seek as other tracks.
   * Call this before or after load(); the clip is activated on the next sync.
   */
  registerMedia(mediaElement, { start = 0, duration = 0 } = {}) {
    const entry = {
      type: 'external',
      src: mediaElement.src,
      start,
      duration,
      name: mediaElement.src,
      media: mediaElement,
      player: null,
      active: false,
    };
    if (!duration) {
      mediaElement.addEventListener('loadedmetadata', () => {
        entry.duration = mediaElement.duration || 0;
        this.duration = Math.max(this.duration, entry.start + entry.duration);
      });
    }
    if (!this._master && entry.type === 'external') {
      this._master = entry; // VideoScreen video is preferred master clock
    }
    this.clips.push(entry);
    if (this.ready) this._syncClips();
  }

  // ---------------------------------------------------------------- transport
  play() {
    if (this.playing) return;
    this.playing = true;
    for (const c of this.clips) {
      if (c.active) c.media?.play?.().catch(() => {});
    }
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    for (const c of this.clips) c.media?.pause?.();
  }

  toggle() {
    this.playing ? this.pause() : this.play();
  }

  /** Jump the playhead to an absolute time (seconds). */
  seek(t) {
    this.time = Math.max(0, Math.min(t, this.duration));
    this._syncClips(true);
  }

  /** Jump to a fraction (0..1) of the timeline — used by the scrubber. */
  seekFraction(f) {
    this.seek(f * this.duration);
  }

  // -------------------------------------------------------------- per frame
  update(dt) {
    if (this.playing) {
      const m = this._master;
      const masterRunning =
        m != null && m.active && m.media != null &&
        !m.media.paused && !m.media.ended;

      if (masterRunning) {
        // Derive canonical time from the hardware audio/video clock. The master
        // element is never seeked during normal playback, so its decoder is
        // never flushed — this eliminates audio pops caused by drift correction.
        this.time = m.start + m.media.currentTime;
        if (this.loop && m.media.ended) {
          // Loop boundary: accept one seek of the master here.
          this.time = 0;
          this._seekMedia(m, 0);
          m.media.play().catch(() => {});
        }
      } else {
        // Fallback: wall-clock accumulation (master not yet playing or absent).
        // Clamp dt to 100ms to prevent a large time jump after a dropped frame.
        this.time += Math.min(dt, 0.1);
        if (this.time >= this.duration) {
          if (this.loop) this.time %= this.duration || 1;
          else {
            this.time = this.duration;
            this.pause();
          }
        }
      }
    }
    this._syncClips();
    for (const c of this.clips) {
      if (c.active && c.player) c.player.update(); // per-frame player update
    }
  }

  /**
   * Add/remove clips as the playhead crosses their boundaries, and keep active
   * media seeked to the playhead. `force` re-seeks active media even without
   * drift (used after an explicit seek/scrub).
   */
  _syncClips(force = false) {
    for (const c of this.clips) {
      const local = this.time - c.start;
      const enabled = c.type !== 'video' || this.videoEnabled;
      const within = enabled && local >= 0 && (c.duration ? local < c.duration : true);

      if (within && !c.active) {
        c.active = true;
        c.player?.add();
        this._seekMedia(c, local);
        if (this.playing) c.media?.play?.().catch(() => {});
      } else if (!within && c.active) {
        c.active = false;
        c.media?.pause?.();
        c.player?.remove();
      } else if (within && c.active && c.media) {
        const isMaster = c === this._master;
        // Master plays freely; only seek it on an explicit user seek (force=true).
        if (force) {
          this._seekMedia(c, local);
          if (this.playing && isMaster) c.media.play().catch(() => {});
        } else if (!isMaster && Math.abs(c.media.currentTime - local) > DRIFT_TOLERANCE) {
          this._seekMedia(c, local);
        }
      }
    }
  }

  _seekMedia(c, local) {
    if (!c.media) return;
    try {
      c.media.currentTime = Math.max(0, local);
    } catch {
      /* media not ready to seek yet; the next frame will retry */
    }
  }
}
