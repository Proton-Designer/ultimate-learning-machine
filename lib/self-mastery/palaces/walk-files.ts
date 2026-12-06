import { createClient } from "@/lib/supabase/client";
import { supabasePublicEnv } from "@/lib/supabase/env";
import { VIDEO_LIMITS, WALKS_BUCKET } from "./video-stops";

/**
 * Browser helpers for video routes: put a file in the person's own walks folder (with progress, which the Supabase client does not report), take a
 * frame from a video element, and seek to a time. Uploads go with the person's own session, so the bucket's folder rules apply.
 */

export class UploadError extends Error {}

/** Uploads one file to the walks bucket at `path` (inside the person's own folder), replacing what is there. Calls onProgress with 0..1. */
export async function uploadWalkFile(path: string, file: Blob, contentType: string, onProgress?: (done: number) => void): Promise<void> {
  const { data } = await createClient().auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new UploadError("You were signed out, so the walk wasn't saved.");
  const { url, anonKey } = supabasePublicEnv();
  const target = `${url.replace(/\/$/, "")}/storage/v1/object/${WALKS_BUCKET}/${path.split("/").map(encodeURIComponent).join("/")}`;
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", target);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("apikey", anonKey);
    xhr.setRequestHeader("x-upsert", "true");
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.setRequestHeader("cache-control", "max-age=3600");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      if (xhr.status === 413) return reject(new UploadError("The video is too big. Record a shorter walk."));
      reject(new UploadError("The upload didn't finish. Try again."));
    };
    xhr.onerror = () => reject(new UploadError("The upload stopped. Check your connection and try again."));
    xhr.send(file);
  });
  onProgress?.(1);
}

/** The frame the video element shows now, as a JPEG at most VIDEO_LIMITS.frameWidth wide. */
export async function captureFrame(video: HTMLVideoElement): Promise<Blob> {
  const w = video.videoWidth || 1280;
  const h = video.videoHeight || 720;
  const scale = Math.min(1, VIDEO_LIMITS.frameWidth / w);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("no frame"))), "image/jpeg", 0.82));
}

/** Moves the video to `ms` and waits until that frame is ready. */
export function seekTo(video: HTMLVideoElement, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const target = ms / 1000;
    if (Math.abs(video.currentTime - target) < 0.02 && video.readyState >= 2) return resolve();
    const done = () => {
      video.removeEventListener("seeked", done);
      resolve();
    };
    video.addEventListener("seeked", done);
    video.currentTime = target;
  });
}

/** A video file's length in ms, read from its metadata; null when the browser can't tell (some recordings report no length). */
export function videoLength(src: string): Promise<number | null> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.muted = true;
    v.onloadedmetadata = () => resolve(Number.isFinite(v.duration) && v.duration > 0 ? Math.round(v.duration * 1000) : null);
    v.onerror = () => resolve(null);
    v.src = src;
  });
}
