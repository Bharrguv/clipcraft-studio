import { describe, expect, test } from "bun:test";
import { ProjectSchema } from "./index";
import { splitClip, rippleDelete } from "./mutations.ts";

const createMockProject = () =>
  ProjectSchema.parse({
    id: "proj_1",
    fps: 30,
    width: 1080,
    height: 1920,
    assets: {
      vid_1: { id: "vid_1", url: "/sample.mp4", duration: 20, type: "video" },
    },
    tracks: [{ id: "track_v1", name: "Main Video", type: "video", zIndex: 0 }],
    clips: [
      {
        id: "clip_1",
        type: "video",
        trackId: "track_v1",
        assetId: "vid_1",
        start: 0,
        duration: 10,
        sourceOffset: 2,  
      },
    ],
  });

describe("Timeline Math Engine", () => {
  test("splitClip preserves exact sourceOffset continuity", () => {
    const proj = createMockProject();
    const next = splitClip(proj, "clip_1", 4);

    expect(next.clips).toHaveLength(2);
    expect(next.clips[0]).toMatchObject({ start: 0, duration: 4, sourceOffset: 2 });
    expect(next.clips[1]).toMatchObject({ start: 4, duration: 6, sourceOffset: 6 });
  });

  test("rippleDelete cuts middle silence and shifts downstream clips cleanly", () => {
    const proj = createMockProject();
   
    const next = rippleDelete(proj, 3, 5);

    expect(next.clips).toHaveLength(2);
   
    expect(next.clips[0]).toMatchObject({ start: 0, duration: 3, sourceOffset: 2 });
  
    expect(next.clips[1]).toMatchObject({ start: 3, duration: 5, sourceOffset: 7 });
  });
});