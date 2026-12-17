import type { Project, Clip } from "./index.ts";

export function splitClip(
  project: Project,
  clipId: string,
  splitTime: number,
): Project {
  const clipIndex = project.clips.findIndex((c) => c.id === clipId);
  const clip = project.clips[clipIndex];

  if (clipIndex === -1 || !clip) {
    throw new Error(`Clip ${clipId} not found`);
  }

  const clipEnd = clip.start + clip.duration;
    if (splitTime <= clip.start + 0.05 || splitTime >= clipEnd - 0.05) {
    throw new Error(
      `Invalid splitTime ${splitTime}s for clip [${clip.start}s, ${clipEnd}s]`,
    );
  }

  const leftDuration = Number((splitTime - clip.start).toFixed(4));
  const rightDuration = Number((clipEnd - splitTime).toFixed(4));

  const leftClip: Clip = {
    ...clip,
    duration: leftDuration,
  };

  const rightClip: Clip = {
    ...clip,
    id: `${clip.id}_part2_${Date.now().toString(36)}`,
    start: splitTime,
    duration: rightDuration,
    sourceOffset: Number((clip.sourceOffset + leftDuration).toFixed(4)),
  };

  const updatedClips = [...project.clips];
  updatedClips.splice(clipIndex, 1, leftClip, rightClip);

  return {
    ...project,
    clips: updatedClips,
  };
}

/**
 * Ripple Delete: Removes a time range [rangeStart, rangeEnd] across ALL tracks
 * (used when cutting dead air/silences) and shifts all downstream clips left
 * so there are zero black gaps.
 */
export function rippleDelete(
  project: Project,
  rangeStart: number,
  rangeEnd: number,
): Project {
  const cutDuration = Number((rangeEnd - rangeStart).toFixed(4));
  if (cutDuration <= 0) {
    throw new Error("rangeEnd must be greater than rangeStart");
  }

  const nextClips: Clip[] = [];

  for (const clip of project.clips) {
    const clipEnd = clip.start + clip.duration;

   
    if (clipEnd <= rangeStart) {
      nextClips.push(clip);
      continue;
    }

   
    if (clip.start >= rangeEnd) {
      nextClips.push({
        ...clip,
        start: Number((clip.start - cutDuration).toFixed(4)),
      });
      continue;
    }

  
    if (clip.start >= rangeStart && clipEnd <= rangeEnd) {
      continue;
    }

   
    if (clip.start < rangeStart && clipEnd > rangeEnd) {
      const leftDur = Number((rangeStart - clip.start).toFixed(4));
      const rightDur = Number((clipEnd - rangeEnd).toFixed(4));
      const skippedSource = Number((rangeEnd - clip.start).toFixed(4));

      nextClips.push(
        { ...clip, duration: leftDur },
        {
          ...clip,
          id: `${clip.id}_postcut_${Date.now().toString(36)}`,
          start: rangeStart, 
          duration: rightDur,
          sourceOffset: Number((clip.sourceOffset + skippedSource).toFixed(4)),
        },
      );
      continue;
    }

 
    if (
      clip.start < rangeStart &&
      clipEnd > rangeStart &&
      clipEnd <= rangeEnd
    ) {
      nextClips.push({
        ...clip,
        duration: Number((rangeStart - clip.start).toFixed(4)),
      });
      continue;
    }

    
    if (
      clip.start >= rangeStart &&
      clip.start < rangeEnd &&
      clipEnd > rangeEnd
    ) {
      const trimmedHead = Number((rangeEnd - clip.start).toFixed(4));
      nextClips.push({
        ...clip,
        start: rangeStart,
        duration: Number((clipEnd - rangeEnd).toFixed(4)),
        sourceOffset: Number((clip.sourceOffset + trimmedHead).toFixed(4)),
      });
    }
  }

  return {
    ...project,
    clips: nextClips,
  };
}
