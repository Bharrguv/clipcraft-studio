import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import {
  ClipSchema,
  ProjectSchema,
  splitClip,
  rippleDelete,
  type Project,
} from "@clipcraft/timeline-schema";

const STUDIO_API_URL =
  process.env.CLIPCRAFT_API_URL ?? "http://localhost:3000/api/project";

async function fetchLiveProject(): Promise<Project> {
  const res = await fetch(STUDIO_API_URL);
  if (!res.ok) {
    throw new Error(
      `ClipCraft Studio API unreachable (${res.status}). Is apps/web running?`,
    );
  }
  const data = (await res.json()) as { project: Project | null };
  if (!data.project) {
    throw new Error(
      "No video project loaded in ClipCraft Studio yet. Import an .mp4 first.",
    );
  }
  return ProjectSchema.parse(data.project);
}

async function commitLiveProject(updated: Project): Promise<Project> {
  const validated = ProjectSchema.parse(updated);
  const res = await fetch(STUDIO_API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ project: validated }),
  });
  if (!res.ok) {
    throw new Error(`Failed to sync timeline update: HTTP ${res.status}`);
  }
  return validated;
}

function createServer() {
  const server = new McpServer({
    name: "clipcraft-timeline-mcp",
    version: "0.1.0",
  });

  
  server.registerTool(
    "get_timeline",
    {
      description:
        "Returns the current ClipCraft Studio timeline scene graph, including tracks, clips, timestamps, and active text overlays.",
      inputSchema: z.object({}),
    },
    async () => {
      const project = await fetchLiveProject();
      return {
        content: [{ type: "text", text: JSON.stringify(project, null, 2) }],
      };
    },
  );

  
  server.registerTool(
    "split_clip",
    {
      description:
        "Splits an existing video or overlay clip into two consecutive clips at splitTime (in seconds).",
      inputSchema: z.object({
        clipId: z
          .string()
          .describe("ID of the clip to split (e.g., 'clip_main')"),
        splitTime: z
          .number()
          .positive()
          .describe("Timeline timestamp in seconds where the cut happens"),
      }),
    },
    async ({ clipId, splitTime }) => {
      const project = await fetchLiveProject();
      const updated = await commitLiveProject(
        splitClip(project, clipId, splitTime),
      );
      return {
        content: [
          {
            type: "text",
            text: `Split clip '${clipId}' at ${splitTime}s. Total clips: ${updated.clips.length}.`,
          },
        ],
      };
    },
  );

 
  server.registerTool(
    "ripple_delete",
    {
      description:
        "Removes a time range [startTime, endTime] from the timeline and shifts all downstream clips and captions left so there is no gap.",
      inputSchema: z.object({
        startTime: z
          .number()
          .min(0)
          .describe("Start of the cut range in seconds"),
        endTime: z
          .number()
          .positive()
          .describe("End of the cut range in seconds"),
      }),
    },
    async ({ startTime, endTime }) => {
      const project = await fetchLiveProject();
      const updated = await commitLiveProject(
        rippleDelete(project, startTime, endTime),
      );
      return {
        content: [
          {
            type: "text",
            text: `Ripple-deleted ${startTime}s to ${endTime}s (removed ${(endTime - startTime).toFixed(2)}s). Remaining clips: ${updated.clips.length}.`,
          },
        ],
      };
    },
  );


  server.registerTool(
    "add_kinetic_caption",
    {
      description:
        "Adds an animated word-highlighted kinetic caption overlay onto the timeline at startTime.",
      inputSchema: z.object({
        text: z.string().min(1).describe("Caption phrase to display"),
        startTime: z.number().min(0).describe("Timeline start time in seconds"),
        duration: z
          .number()
          .positive()
          .default(2.0)
          .describe("Duration in seconds"),
        preset: z
          .enum([
            "hormozi-pop",
            "minimal-fade",
            "glow-callout",
            "behind-subject",
          ])
          .default("hormozi-pop"),
        highlightColor: z
          .string()
          .default("#FACC15")
          .describe("Hex color for active word highlight"),
      }),
    },
    async ({ text, startTime, duration, preset, highlightColor }) => {
      const project = await fetchLiveProject();
      const words = text.trim().split(/\s+/);
      const perWord = duration / words.length;

      const newClip = {
        id: `cap_mcp_${Date.now().toString(36)}`,
        type: "kinetic-text" as const,
        trackId: "track_captions",
        start: startTime,
        duration,
        text: text.trim(),
        preset,
        fontSize: 82,
        color: "#FFFFFF",
        highlightColor,
        words: words.map((word, idx) => ({
          word,
          start: Number((idx * perWord).toFixed(3)),
          end: Number(((idx + 1) * perWord).toFixed(3)),
        })),
      };
      const validatedClip = ClipSchema.parse(newClip);

      const updated = await commitLiveProject({
        ...project,
        clips: [...project.clips, validatedClip],
      });

      return {
        content: [
          {
            type: "text",
            text: `Added kinetic caption '${text}' (${newClip.id}) at ${startTime}s–${(startTime + duration).toFixed(2)}s. Total clips: ${updated.clips.length}.`,
          },
        ],
      };
    },
  );

 
  server.registerTool(
    "add_punch_zoom",
    {
      description:
        "Applies a spring-eased punch-in zoom keyframe animation on the active video clip at startTime.",
      inputSchema: z.object({
        startTime: z
          .number()
          .min(0)
          .describe("Timeline timestamp in seconds to trigger the punch-in"),
        peakScale: z
          .number()
          .min(1.05)
          .max(2.0)
          .default(1.18)
          .describe("Peak zoom scale (e.g., 1.18)"),
        duration: z
          .number()
          .positive()
          .default(1.2)
          .describe("Total zoom in-and-out duration in seconds"),
      }),
    },
    async ({ startTime, peakScale, duration }) => {
      const project = await fetchLiveProject();
      const target = project.clips.find(
        (c) =>
          c.type === "video" &&
          startTime >= c.start &&
          startTime < c.start + c.duration,
      );
      if (!target) {
        throw new Error(`No video clip found at ${startTime}s`);
      }

      const localT = Number((startTime - target.start).toFixed(3));
      const updated = await commitLiveProject({
        ...project,
        clips: project.clips.map((c) =>
          c.id === target.id
            ? {
                ...c,
                transform: {
                  ...c.transform,
                  scale: [
                    { time: localT, value: 1, easing: "linear" },
                    {
                      time: Number((localT + duration * 0.28).toFixed(3)),
                      value: peakScale,
                      easing: "spring",
                    },
                    {
                      time: Number((localT + duration).toFixed(3)),
                      value: 1,
                      easing: "ease-in-out",
                    },
                  ],
                },
              }
            : c,
        ),
      });

      return {
        content: [
          {
            type: "text",
            text: `Applied ${peakScale}x spring punch-zoom on '${target.id}' at ${startTime}s. Total clips: ${updated.clips.length}.`,
          },
        ],
      };
    },
  );

  return server;
}

void serveStdio(createServer);
console.error("ClipCraft MCP server running on stdio");
