import * as fs from "fs";
import * as path from "path";

export function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

const COMBINING_MARKS = /[̀-ͯ]/g;

export function sanitizeFilename(name: string, maxLength = 120): string {
  const cleaned = name
    .normalize("NFKD")
    .replace(COMBINING_MARKS, "")
    .replace(/[/\\?%*:|"<>]/g, "-")
    .replace(/\s+/g, "_")
    .trim();
  return cleaned.slice(0, maxLength) || "documento";
}

export function appendJsonLine(filePath: string, data: unknown): void {
  fs.appendFileSync(filePath, JSON.stringify(data) + "\n");
}

export function writeJson(filePath: string, data: unknown): void {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

export function readJsonSafe<T>(filePath: string, fallback: T): T {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf-8")) as T;
  } catch {
    return fallback;
  }
}
