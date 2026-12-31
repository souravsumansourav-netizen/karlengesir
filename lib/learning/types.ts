export type LearningPlatform = "youtube" | "instagram" | "tiktok" | "x" | "web";

export interface LearningTool {
  name: string;
  what: string;
  link: string | null;
}

export interface LearningItem {
  id: string;
  url: string;
  platform: LearningPlatform;
  title: string;
  author: string;
  thumbnail: string | null;
  note: string;
  transcript_source: string | null;
  topic: string;
  summary: string[];
  tools: LearningTool[];
  provider: string | null;
  status: "ready" | "failed";
  error: string | null;
  created_at: string;
}

export const LEARNING_COLUMNS =
  "id, url, platform, title, author, thumbnail, note, transcript_source, topic, summary, tools, provider, status, error, created_at";

export const SUPADATA_FREE_CREDITS = 100;
