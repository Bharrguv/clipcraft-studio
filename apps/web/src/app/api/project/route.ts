import { NextResponse } from "next/server";
import { ProjectSchema, type Project } from "@clipcraft/timeline-schema";


let activeProject: Project | null = null;

export async function GET() {
  return NextResponse.json({ project: activeProject });
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    if (!body.project) {
      activeProject = null;
      return NextResponse.json({ project: null });
    }
    activeProject = ProjectSchema.parse(body.project);
    return NextResponse.json({ project: activeProject });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid project payload" },
      { status: 400 },
    );
  }
}
