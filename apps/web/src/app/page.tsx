"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  ProjectSchema,
  rippleDelete,
  splitClip,
  type Project,
} from "@clipcraft/timeline-schema";
import { TimelineCompositor } from "@clipcraft/media-engine";

export default function ClipCraftStudio() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const compositorRef = useRef<TimelineCompositor | null>(null);
  const playheadRef = useRef(0);
  const lastSyncedJsonRef = useRef<string>("");

  const [project, setProject] = useState<Project | null>(null);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [totalDuration, setTotalDuration] = useState(0);
  const [captionInput, setCaptionInput] = useState("WATCH THIS");
  const [exportProgress, setExportProgress] = useState<number | null>(null);

  useEffect(() => {
    compositorRef.current = new TimelineCompositor();
    return () => {
      compositorRef.current?.stopPlayback();
    };
  }, []);

  
  useEffect(() => {
    const isLocalHost =
      window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1";
    if (!isLocalHost || !project) return;

    const serialized = JSON.stringify(project);
    if (serialized === lastSyncedJsonRef.current) return;
    lastSyncedJsonRef.current = serialized;

    fetch("/api/project", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project }),
    }).catch(() => {});
  }, [project]);

  
  useEffect(() => {
    const isLocalHost =
      window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1";
    if (!isLocalHost || !project || isPlaying) return;

    const interval = setInterval(async () => {
      try {
        const res = await fetch("/api/project");
        const data = (await res.json()) as { project: Project | null };
        if (!data.project) return;

        const incoming = JSON.stringify(data.project);
        if (incoming !== lastSyncedJsonRef.current) {
          lastSyncedJsonRef.current = incoming;
          setProject(data.project);

          const videoClips = data.project.clips.filter(
            (c) => c.type === "video",
          );
          if (videoClips.length > 0) {
            const maxEnd = Math.max(
              ...videoClips.map((c) => c.start + c.duration),
            );
            setTotalDuration(Number(maxEnd.toFixed(4)));
            if (playheadRef.current > maxEnd) {
              playheadRef.current = 0;
              setCurrentTime(0);
            }
          }
        }
      } catch {}
    }, 800);

    return () => clearInterval(interval);
  }, [project, isPlaying]);

  useEffect(() => {
    if (isPlaying || !project || !canvasRef.current || !compositorRef.current)
      return;
    const ctx = canvasRef.current.getContext("2d");
    if (!ctx) return;

    playheadRef.current = currentTime;
    compositorRef.current.renderFrame(project, currentTime, ctx);
  }, [project, currentTime, isPlaying]);

  const togglePlayback = async () => {
    if (!project || !compositorRef.current) return;

    if (isPlaying) {
      setIsPlaying(false);
      await compositorRef.current.stopPlayback();
      setCurrentTime(Number(playheadRef.current.toFixed(3)));
      return;
    }

    const startFrom =
      playheadRef.current >= totalDuration - 0.05 ? 0 : playheadRef.current;
    playheadRef.current = startFrom;
    setCurrentTime(startFrom);

    await compositorRef.current.startPlayback(project, startFrom);
    setIsPlaying(true);
  };

  useEffect(() => {
    if (!isPlaying || !project || !canvasRef.current || !compositorRef.current)
      return;
    const ctx = canvasRef.current.getContext("2d");
    if (!ctx) return;

    let cancelled = false;
    let lastWallTime = performance.now();
    let lastUiSync = lastWallTime;
    let rafId: number;

    const tick = async (now: number) => {
      if (cancelled) return;

      const deltaSec = (now - lastWallTime) / 1000;
      lastWallTime = now;

      const nextTime = playheadRef.current + deltaSec;
      if (nextTime >= totalDuration) {
        playheadRef.current = 0;
        setCurrentTime(0);
        setIsPlaying(false);
        await compositorRef.current?.stopPlayback();
        return;
      }

      playheadRef.current = nextTime;
      await compositorRef.current?.renderFrame(project, nextTime, ctx);

      if (cancelled) return;

      if (now - lastUiSync > 65) {
        lastUiSync = now;
        setCurrentTime(Number(nextTime.toFixed(2)));
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [isPlaying, project, totalDuration]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !compositorRef.current) return;

    setIsPlaying(false);
    await compositorRef.current.stopPlayback();

    const duration = await compositorRef.current.loadAssetFile(
      "vid_main",
      file,
    );
    playheadRef.current = 0;
    setTotalDuration(duration);
    setCurrentTime(0);

    const initialProject = ProjectSchema.parse({
      id: "proj_live_1",
      fps: 30,
      width: 1080,
      height: 1920,
      assets: {
        vid_main: {
          id: "vid_main",
          url: URL.createObjectURL(file),
          duration,
          type: "video",
        },
      },
      tracks: [
        { id: "track_video", name: "Video Track", type: "video", zIndex: 0 },
        { id: "track_captions", name: "Text & FX", type: "overlay", zIndex: 1 },
      ],
      clips: [
        {
          id: "clip_main",
          type: "video",
          trackId: "track_video",
          assetId: "vid_main",
          start: 0,
          duration,
          sourceOffset: 0,
        },
      ],
    });

    setProject(initialProject);
    setSelectedClipId("clip_main");
  };

  const handleSplitAtPlayhead = () => {
    if (!project) return;
    const t = playheadRef.current;
    const target = project.clips.find(
      (c) =>
        (selectedClipId ? c.id === selectedClipId : c.type === "video") &&
        t > c.start + 0.08 &&
        t < c.start + c.duration - 0.08,
    );
    if (!target) return;
    setProject(splitClip(project, target.id, Number(t.toFixed(4))));
  };

  const handleDeleteSelected = () => {
    if (!project || !selectedClipId) return;
    const target = project.clips.find((c) => c.id === selectedClipId);
    if (!target) return;

    if (target.type === "video") {
      const updated = rippleDelete(
        project,
        target.start,
        Number((target.start + target.duration).toFixed(4)),
      );
      setProject(updated);
      setTotalDuration((prev) =>
        Math.max(0.5, Number((prev - target.duration).toFixed(4))),
      );
      playheadRef.current = target.start;
      setCurrentTime(target.start);
    } else {
      setProject(
        ProjectSchema.parse({
          ...project,
          clips: project.clips.filter((c) => c.id !== selectedClipId),
        }),
      );
    }
    setSelectedClipId(null);
  };

  const handleAddPunchZoom = () => {
    if (!project) return;
    const t = playheadRef.current;
    const target = project.clips.find(
      (c) => c.type === "video" && t >= c.start && t <= c.start + c.duration,
    );
    if (!target) return;

    const localT = Number((t - target.start).toFixed(3));
    setProject(
      ProjectSchema.parse({
        ...project,
        clips: project.clips.map((c) =>
          c.id === target.id
            ? {
                ...c,
                transform: {
                  ...c.transform,
                  scale: [
                    { time: localT, value: 1, easing: "linear" },
                    { time: localT + 0.35, value: 1.2, easing: "spring" },
                    { time: localT + 1.4, value: 1, easing: "ease-in-out" },
                  ],
                },
              }
            : c,
        ),
      }),
    );
  };

  const handleAddCaption = () => {
    if (!project || !captionInput.trim()) return;
    const t = playheadRef.current;
    const wordsArray = captionInput.trim().split(/\s+/);
    const clipDuration = Math.min(2.5, Math.max(0.8, totalDuration - t));
    const perWord = clipDuration / wordsArray.length;

    const newClip = {
      id: `cap_${Date.now().toString(36)}`,
      type: "kinetic-text" as const,
      trackId: "track_captions",
      start: Number(t.toFixed(3)),
      duration: Number(clipDuration.toFixed(3)),
      text: captionInput.trim(),
      preset: "hormozi-pop" as const,
      fontSize: 82,
      color: "#FFFFFF",
      highlightColor: "#FACC15",
      words: wordsArray.map((w, idx) => ({
        word: w,
        start: Number((idx * perWord).toFixed(3)),
        end: Number(((idx + 1) * perWord).toFixed(3)),
      })),
    };

    setProject(
      ProjectSchema.parse({
        ...project,
        clips: [...project.clips, newClip],
      }),
    );
    setSelectedClipId(newClip.id);
  };

  const handleExportMp4 = async () => {
    if (!project || !compositorRef.current) return;
    setIsPlaying(false);
    await compositorRef.current.stopPlayback();
    setExportProgress(1);

    const blob = await compositorRef.current.exportToMp4(
      project,
      totalDuration,
      (pct) => {
        setExportProgress(pct);
      },
    );

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "clipcraft-export.mp4";
    a.click();
    URL.revokeObjectURL(url);
    setExportProgress(null);
  };

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col justify-between p-4 gap-4 select-none">
      <header className="w-full flex items-center justify-between border-b border-zinc-800 pb-3">
        <div className="flex items-center gap-3">
          <span className="w-3 h-3 rounded-full bg-amber-400" />
          <h1 className="text-lg font-bold tracking-tight">ClipCraft Studio</h1>
        </div>

        <div className="flex items-center gap-3">
          <label className="cursor-pointer bg-zinc-800 hover:bg-zinc-700 text-zinc-100 font-medium text-xs px-3.5 py-2 rounded-lg transition">
            + Import .MP4
            <input
              type="file"
              accept="video/mp4,video/quicktime"
              onChange={handleFileUpload}
              className="hidden"
            />
          </label>

          <button
            disabled={!project || exportProgress !== null}
            onClick={handleExportMp4}
            className="bg-amber-400 hover:bg-amber-300 text-zinc-950 font-semibold text-xs px-4 py-2 rounded-lg transition disabled:opacity-40"
          >
            {exportProgress !== null
              ? `Rendering ${exportProgress}%...`
              : "Export .MP4"}
          </button>
        </div>
      </header>

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
        <div className="lg:col-span-4 bg-zinc-900/70 border border-zinc-800 rounded-xl p-4 flex flex-col gap-4 self-stretch">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Edit & Motion Tools
          </h2>

          <div className="grid grid-cols-2 gap-2">
            <button
              disabled={!project}
              onClick={handleSplitAtPlayhead}
              className="px-3 py-2 text-xs font-medium bg-zinc-800 hover:bg-zinc-700 rounded-lg disabled:opacity-40"
            >
              ✂ Split at Playhead
            </button>

            <button
              disabled={!project || !selectedClipId}
              onClick={handleDeleteSelected}
              className="px-3 py-2 text-xs font-medium bg-rose-600/20 text-rose-300 border border-rose-500/30 hover:bg-rose-600/30 rounded-lg disabled:opacity-40"
            >
              🗑 Ripple Delete Clip
            </button>

            <button
              disabled={!project}
              onClick={handleAddPunchZoom}
              className="col-span-2 px-3 py-2 text-xs font-medium bg-indigo-600/20 text-indigo-300 border border-indigo-500/30 hover:bg-indigo-600/30 rounded-lg disabled:opacity-40"
            >
              🔍 Add Spring Punch-Zoom at Playhead
            </button>
          </div>

          <div className="border-t border-zinc-800 pt-3 flex flex-col gap-2">
            <label className="text-xs text-zinc-400">
              Add Kinetic Caption at Playhead
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={captionInput}
                onChange={(e) => setCaptionInput(e.target.value)}
                placeholder="Type caption text..."
                className="flex-1 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:border-amber-400"
              />
              <button
                disabled={!project}
                onClick={handleAddCaption}
                className="px-3 py-1.5 text-xs font-semibold bg-amber-400 text-zinc-950 rounded-lg hover:bg-amber-300 disabled:opacity-40"
              >
                + Add
              </button>
            </div>
          </div>
        </div>

        <div className="lg:col-span-4 flex flex-col items-center justify-center">
          <canvas
            ref={canvasRef}
            width={1080}
            height={1920}
            className="w-[240px] h-[426px] bg-black rounded-xl shadow-2xl border border-zinc-800"
          />

          <div className="mt-3 flex items-center gap-4 text-xs font-mono">
            <span className="text-amber-400">{currentTime.toFixed(2)}s</span>
            <button
              disabled={!project}
              onClick={togglePlayback}
              className="px-4 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-white font-sans font-semibold rounded-lg disabled:opacity-40"
            >
              {isPlaying ? "⏸ Pause" : "▶ Play"}
            </button>
            <span className="text-zinc-500">{totalDuration.toFixed(2)}s</span>
          </div>
        </div>

        <div className="lg:col-span-4 bg-zinc-900/70 border border-zinc-800 rounded-xl p-4 self-stretch flex flex-col">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2">
            Live Scene Graph JSON
          </h2>
          <pre className="flex-1 text-[10px] font-mono text-emerald-400 bg-zinc-950 p-3 rounded-lg overflow-auto max-h-[380px]">
            {project
              ? JSON.stringify(project, null, 2)
              : "// Import an .mp4 file to inspect live timeline state"}
          </pre>
        </div>
      </div>

      <div className="w-full bg-zinc-900/90 border border-zinc-800 rounded-xl p-3 flex flex-col gap-2">
        <div className="flex items-center justify-between text-[11px] text-zinc-400">
          <span>
            MULTI-TRACK TIMELINE (Click timeline to scrub • Click clip to
            select)
          </span>
          <span>Selected: {selectedClipId ?? "None"}</span>
        </div>

        <div
          onClick={async (e) => {
            if (!project || totalDuration <= 0) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(
              0,
              Math.min(1, (e.clientX - rect.left) / rect.width),
            );
            const newTime = Number((ratio * totalDuration).toFixed(3));

            setIsPlaying(false);
            await compositorRef.current?.stopPlayback();
            playheadRef.current = newTime;
            setCurrentTime(newTime);
          }}
          className="relative w-full h-28 bg-zinc-950 rounded-lg border border-zinc-800 overflow-hidden cursor-pointer flex flex-col justify-center gap-2 p-2"
        >
          {totalDuration > 0 && (
            <div
              style={{ left: `${(currentTime / totalDuration) * 100}%` }}
              className="absolute top-0 bottom-0 w-0.5 bg-red-500 z-20 pointer-events-none"
            />
          )}

          <div className="relative w-full h-9 bg-zinc-900/60 rounded">
            {project?.clips
              .filter((c) => c.type === "kinetic-text")
              .map((clip) => (
                <div
                  key={clip.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedClipId(clip.id);
                  }}
                  style={{
                    left: `${(clip.start / totalDuration) * 100}%`,
                    width: `${(clip.duration / totalDuration) * 100}%`,
                  }}
                  className={`absolute top-1 bottom-1 rounded px-2 flex items-center text-[10px] font-semibold truncate border ${
                    selectedClipId === clip.id
                      ? "bg-amber-400 text-zinc-950 border-white"
                      : "bg-amber-500/20 text-amber-300 border-amber-500/40"
                  }`}
                >
                  {clip.text}
                </div>
              ))}
          </div>

          <div className="relative w-full h-11 bg-zinc-900/60 rounded">
            {project?.clips
              .filter((c) => c.type === "video")
              .map((clip) => (
                <div
                  key={clip.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedClipId(clip.id);
                  }}
                  style={{
                    left: `${(clip.start / totalDuration) * 100}%`,
                    width: `${(clip.duration / totalDuration) * 100}%`,
                  }}
                  className={`absolute top-1 bottom-1 rounded px-2 flex items-center text-[11px] font-medium truncate border ${
                    selectedClipId === clip.id
                      ? "bg-sky-500/40 text-white border-sky-300"
                      : "bg-sky-600/20 text-sky-300 border-sky-500/40"
                  }`}
                >
                  🎞 {clip.id} ({clip.duration.toFixed(1)}s)
                </div>
              ))}
          </div>
        </div>
      </div>
    </main>
  );
}
