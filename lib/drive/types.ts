export type DriveRole = "owner" | "editor" | "viewer";
export type DriveView = "my" | "shared" | "recent" | "starred" | "trash" | "search";

export interface DriveItem {
  id: string;
  owner_id: string;
  parent_id: string | null;
  type: "folder" | "file";
  name: string;
  mime_type: string | null;
  size_bytes: number;
  starred: boolean;
  trashed_at: string | null;
  link_enabled: boolean;
  link_token: string | null;
  created_at: string;
  updated_at: string;
  /** Filled in by the API */
  owner_name?: string;
  role?: DriveRole;
}

export interface Crumb {
  id: string | null;
  name: string;
}

export interface DriveShare {
  user_id: string;
  username: string;
  email: string | null;
  role: "viewer" | "editor";
}

export interface DriveMe {
  id: string;
  email: string | null;
  username: string;
  fullAccess: boolean;
  usedBytes: number;
}

/** Columns safe to send to the browser (never storage_key). */
export const ITEM_COLUMNS =
  "id, owner_id, parent_id, type, name, mime_type, size_bytes, starred, trashed_at, link_enabled, link_token, created_at, updated_at";
