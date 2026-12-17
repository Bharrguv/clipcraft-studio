import { z } from "zod";

export const KeyframeSchema = z.object({
  time: z.number().min(0),
  value: z.number(),
  easing: z.enum(["linear", "ease-in-out", "spring"]).default("ease-in-out"),
});

export const ClipTransformSchema = z.object({
  scale: z
    .array(KeyframeSchema)
    .default([{ time: 0, value: 1, easing: "linear" }]),
  x: z.array(KeyframeSchema).default([{ time: 0, value: 0, easing: "linear" }]),
  y: z.array(KeyframeSchema).default([{ time: 0, value: 0, easing: "linear" }]),
  opacity: z
    .array(KeyframeSchema)
    .default([{ time: 0, value: 1, easing: "linear" }]),
});

export const BaseClipSchema = z.object({
  id: z.string(),
  trackId: z.string(),
  start: z.number().min(0),
  duration: z.number().positive(),
  sourceOffset: z.number().min(0).default(0),
  transform: ClipTransformSchema.default({
    scale: [{ time: 0, value: 1, easing: "linear" }],
    x: [{ time: 0, value: 0, easing: "linear" }],
    y: [{ time: 0, value: 0, easing: "linear" }],
    opacity: [{ time: 0, value: 1, easing: "linear" }],
  }),
});

export const VideoClipSchema = BaseClipSchema.extend({
  type: z.literal("video"),
  assetId: z.string(),
  volume: z.number().min(0).max(2).default(1),
  rotoMaskAssetId: z.string().optional(),
});

export const KineticTextClipSchema = BaseClipSchema.extend({
  type: z.literal("kinetic-text"),
  text: z.string(),
  preset: z.enum([
    "hormozi-pop",
    "minimal-fade",
    "glow-callout",
    "behind-subject",
  ]),
  fontFamily: z.string().default("Inter"),
  fontSize: z.number().default(64),
  color: z.string().default("#FFFFFF"),
  highlightColor: z.string().default("#FACC15"),
  words: z
    .array(
      z.object({
        word: z.string(),
        start: z.number(),
        end: z.number(),
      }),
    )
    .optional(),
});

export const ClipSchema = z.discriminatedUnion("type", [
  VideoClipSchema,
  KineticTextClipSchema,
]);

export const TrackSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(["video", "overlay", "audio"]),
  zIndex: z.number().int(),
  muted: z.boolean().default(false),
});

export const ProjectSchema = z.object({
  id: z.string(),
  fps: z.number().default(30),
  width: z.number().default(1080),
  height: z.number().default(1920),
  assets: z.record(
    z.string(),
    z.object({
      id: z.string(),
      url: z.string(),
      duration: z.number(),
      type: z.enum(["video", "audio", "mask"]),
    }),
  ),
  tracks: z.array(TrackSchema),
  clips: z.array(ClipSchema),
});


export type Project = z.infer<typeof ProjectSchema>;
export type Clip = z.infer<typeof ClipSchema>;
export type VideoClip = z.infer<typeof VideoClipSchema>;
export type KineticTextClip = z.infer<typeof KineticTextClipSchema>;
export type Keyframe = z.infer<typeof KeyframeSchema>;

export * from "./mutations";
