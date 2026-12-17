import {
  Input,
  ALL_FORMATS,
  BlobSource,
  VideoSampleSink,
  AudioBufferSink,
  Output,
  Mp4OutputFormat,
  BufferTarget,
  CanvasSource,
  QUALITY_HIGH,
  type VideoSample,
} from "mediabunny";
import type {
  Project,
  VideoClip,
  KineticTextClip,
} from "@clipcraft/timeline-schema";
import { evaluateKeyframes } from "./keyframes";

interface ClipStreamState {
  iterator: AsyncGenerator<VideoSample, void, unknown>;
  current: VideoSample | null;
  next: VideoSample | null;
  done: boolean;
}

export class TimelineCompositor {
  private videoSinks = new Map<string, VideoSampleSink>();
  private audioSinks = new Map<string, AudioBufferSink>();
  private activeStreams = new Map<string, ClipStreamState>();
  private audioCtx: AudioContext | null = null;
  private activeAudioNodes: AudioBufferSourceNode[] = [];
  private isPlaying = false;
  private isRendering = false;

  async loadAssetFile(assetId: string, file: File | Blob): Promise<number> {
    const input = new Input({
      formats: ALL_FORMATS,
      source: new BlobSource(file),
    });

    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack) {
      throw new Error(`Asset ${assetId} has no video track`);
    }

    const duration = await input.computeDuration();
    this.videoSinks.set(assetId, new VideoSampleSink(videoTrack));

    const audioTrack = await input.getPrimaryAudioTrack();
    if (audioTrack) {
      this.audioSinks.set(assetId, new AudioBufferSink(audioTrack));
    }

    return duration;
  }

  /**
   * Primes sequential WebCodecs video iterators + Web Audio nodes for buttery playback.
   */
  async startPlayback(
    project: Project,
    startTimelineTime: number,
  ): Promise<void> {
    await this.stopPlayback();
    this.isPlaying = true;

   
    for (const clip of project.clips) {
      if (clip.type !== "video") continue;
      if (clip.start + clip.duration <= startTimelineTime) continue;

      const sink = this.videoSinks.get(clip.assetId);
      if (!sink) continue;

      const offsetInClip = Math.max(0, startTimelineTime - clip.start);
      const sourceStart = clip.sourceOffset + offsetInClip;
      const sourceEnd = clip.sourceOffset + clip.duration;

      const iterator = sink.samples(sourceStart, sourceEnd);
      const first = await iterator.next();
      const second = first.done
        ? { done: true, value: undefined }
        : await iterator.next();

      this.activeStreams.set(clip.id, {
        iterator,
        current: first.done ? null : (first.value ?? null),
        next: second.done ? null : (second.value ?? null),
        done: Boolean(second.done),
      });
    }

  
    if (!this.audioCtx) {
      this.audioCtx = new AudioContext();
    }
    if (this.audioCtx.state === "suspended") {
      await this.audioCtx.resume();
    }

    const ctx = this.audioCtx;
    const baseCtxTime = ctx.currentTime + 0.04;

    for (const clip of project.clips) {
      if (clip.type !== "video") continue;
      const clipEnd = clip.start + clip.duration;
      if (clipEnd <= startTimelineTime) continue;

      const audioSink = this.audioSinks.get(clip.assetId);
      if (!audioSink) continue;

      const offsetInClip = Math.max(0, startTimelineTime - clip.start);
      const sourceStart = clip.sourceOffset + offsetInClip;
      const sourceEnd = clip.sourceOffset + clip.duration;
      const delayUntilClipStarts = Math.max(0, clip.start - startTimelineTime);

      (async () => {
        try {
          for await (const { buffer, timestamp } of audioSink.buffers(
            sourceStart,
            sourceEnd,
          )) {
            if (!this.isPlaying || !this.audioCtx) break;
            const relativeOffset = timestamp - sourceStart;
            const scheduleTime =
              baseCtxTime + delayUntilClipStarts + relativeOffset;
            if (scheduleTime < ctx.currentTime - 0.1) continue;

            const node = ctx.createBufferSource();
            node.buffer = buffer;
            node.connect(ctx.destination);
            node.start(Math.max(ctx.currentTime, scheduleTime));
            this.activeAudioNodes.push(node);
          }
        } catch {
          
        }
      })();
    }
  }

  async stopPlayback(): Promise<void> {
    this.isPlaying = false;

    for (const node of this.activeAudioNodes) {
      try {
        node.stop();
        node.disconnect();
      } catch {
       
      }
    }
    this.activeAudioNodes = [];

    for (const stream of this.activeStreams.values()) {
      stream.current?.close();
      stream.next?.close();
      try {
        await stream.iterator.return();
      } catch {
       
      }
    }
    this.activeStreams.clear();
  }

  async renderFrame(
    project: Project,
    timelineTime: number,
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  ): Promise<void> {
    if (this.isRendering) return;
    this.isRendering = true;

    try {
      const { width, height } = project;

      ctx.save();
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, width, height);
      ctx.restore();

      const trackMap = new Map(project.tracks.map((t) => [t.id, t]));

      const activeClips = project.clips
        .filter((clip) => {
          const track = trackMap.get(clip.trackId);
          if (!track || track.muted) return false;
          return (
            timelineTime >= clip.start &&
            timelineTime < clip.start + clip.duration
          );
        })
        .sort((a, b) => {
          const zA = trackMap.get(a.trackId)?.zIndex ?? 0;
          const zB = trackMap.get(b.trackId)?.zIndex ?? 0;
          return zA - zB;
        });

      for (const clip of activeClips) {
        const localTime = timelineTime - clip.start;
       const scale = evaluateKeyframes(
         clip.transform?.scale ?? [],
         localTime,
         1,
       );
       const offsetX = evaluateKeyframes(clip.transform?.x ?? [], localTime, 0);
       const offsetY = evaluateKeyframes(clip.transform?.y ?? [], localTime, 0);
       const opacity = evaluateKeyframes(
         clip.transform?.opacity ?? [],
         localTime,
         1,
       );
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, opacity));
        ctx.translate(width / 2 + offsetX, height / 2 + offsetY);
        ctx.scale(scale, scale);

        if (clip.type === "video") {
          await this.drawVideoClip(clip, localTime, width, height, ctx);
        } else if (clip.type === "kinetic-text") {
          this.drawKineticText(clip, localTime, width, height, ctx);
        }

        ctx.restore();
      }
    } finally {
      this.isRendering = false;
    }
  }

  async exportToMp4(
    project: Project,
    totalDuration: number,
    onProgress?: (pct: number) => void,
  ): Promise<Blob> {
    await this.stopPlayback();
    const canvas = new OffscreenCanvas(project.width, project.height);
    const ctx = canvas.getContext("2d")!;

    const target = new BufferTarget();
    const output = new Output({
      format: new Mp4OutputFormat(),
      target,
    });

    const videoSource = new CanvasSource(canvas, {
      codec: "avc",
      bitrate: QUALITY_HIGH,
    });
    output.addVideoTrack(videoSource, { frameRate: project.fps });

    await output.start();

    const totalFrames = Math.ceil(totalDuration * project.fps);
    const frameDuration = 1 / project.fps;

    for (let i = 0; i < totalFrames; i++) {
      const t = i * frameDuration;
      this.isRendering = false;
      await this.renderFrame(project, t, ctx);
      await videoSource.add(t, frameDuration);
      onProgress?.(Math.round(((i + 1) / totalFrames) * 100));
    }

    await output.finalize();
    return new Blob([target.buffer!], { type: "video/mp4" });
  }

  private async drawVideoClip(
    clip: VideoClip,
    localTime: number,
    canvasW: number,
    canvasH: number,
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  ): Promise<void> {
    const sourceTime = clip.sourceOffset + localTime;

    
    if (this.isPlaying) {
      const stream = this.activeStreams.get(clip.id);
      if (!stream) return;

      while (
        stream.next &&
        stream.next.timestamp <= sourceTime &&
        !stream.done
      ) {
        stream.current?.close();
        stream.current = stream.next;

        const res = await stream.iterator.next();
        if (res.done) {
          stream.next = null;
          stream.done = true;
        } else {
          stream.next = res.value;
        }
      }

      if (stream.current) {
        this.paintSampleCover(stream.current, canvasW, canvasH, ctx);
      }
      return;
    }

    
    const sink = this.videoSinks.get(clip.assetId);
    if (!sink) return;

    const sample = await sink.getSample(sourceTime);
    if (!sample) return;

    try {
      this.paintSampleCover(sample, canvasW, canvasH, ctx);
    } finally {
      sample.close();
    }
  }

  private paintSampleCover(
    sample: VideoSample,
    canvasW: number,
    canvasH: number,
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  ): void {
    const videoRatio = sample.displayWidth / sample.displayHeight;
    const canvasRatio = canvasW / canvasH;
    let drawW = canvasW;
    let drawH = canvasH;

    if (videoRatio > canvasRatio) {
      drawW = canvasH * videoRatio;
    } else {
      drawH = canvasW / videoRatio;
    }

    sample.draw(ctx, -drawW / 2, -drawH / 2, drawW, drawH);
  }

  private drawKineticText(
    clip: KineticTextClip,
    localTime: number,
    canvasW: number,
    canvasH: number,
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  ): void {
    let activeText = clip.text;
    let isHighlighted = false;

    if (clip.words && clip.words.length > 0) {
      const currentWord = clip.words.find(
        (w) => localTime >= w.start && localTime <= w.end,
      );
      if (currentWord) {
        activeText = currentWord.word.toUpperCase();
        isHighlighted = true;
      } else {
        return;
      }
    }

    const yPos =
      clip.preset === "behind-subject" ? -canvasH * 0.12 : canvasH * 0.25;

    ctx.font = `900 ${clip.fontSize}px ${clip.fontFamily}, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    ctx.lineWidth = Math.max(6, clip.fontSize * 0.12);
    ctx.strokeStyle = "#000000";
    ctx.strokeText(activeText, 0, yPos, canvasW * 0.88);

    ctx.fillStyle = isHighlighted ? clip.highlightColor : clip.color;
    ctx.fillText(activeText, 0, yPos, canvasW * 0.88);
  }
}
