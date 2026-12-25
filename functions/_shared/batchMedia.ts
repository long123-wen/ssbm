/**
 * 批量图片上传：一次请求写入多张照片到 R2。
 *
 * 与单张 PUT /api/storage/... 保持同一套会话、归属、类型、体积与审计规则，
 * 目的是把批量导入的 2N 次跨境往返压缩成 2N / BATCH_ITEMS 次。
 */
import type { Env, SessionPrincipal } from './types';
import { HttpError } from './http';
import { audit } from './auth';

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_BATCH_ITEMS = 24;
const MAX_BATCH_JSON_BYTES = 4 * 1024 * 1024;
const R2_CONCURRENCY = 6;
const BUCKET = 'athlete-avatars';

export interface BatchMediaItem {
  path: string;
  base64: string;
  contentType: string;
}

export interface BatchMediaResult {
  index: number;
  path?: string;
  publicUrl?: string;
  ok: boolean;
  error?: string;
}

export function storageOwnerSegment(pathOnly: string): string {
  const parts = pathOnly.split('/').filter(Boolean);
  return parts[0] === 'idcard' ? (parts[1] || '') : (parts[0] || '');
}

export function encodeObjectPath(path: string): string {
  return path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
}

export function decodeBase64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, '');
  if (!clean || !/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 !== 0) {
    throw new HttpError(400, 'Invalid image base64 data', 'INVALID_BATCH_MEDIA');
  }
  let binary: string;
  try {
    binary = atob(clean);
  } catch {
    throw new HttpError(400, 'Invalid image base64 data', 'INVALID_BATCH_MEDIA');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function validateBatchMediaPayload(
  body: unknown,
  session: SessionPrincipal,
  maxJsonBytes = MAX_BATCH_JSON_BYTES,
): BatchMediaItem[] {
  if (!body || typeof body !== 'object') {
    throw new HttpError(400, 'Batch upload payload is required', 'INVALID_BATCH_MEDIA');
  }
  const rawItems = (body as Record<string, unknown>).items;
  if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > MAX_BATCH_ITEMS) {
    throw new HttpError(400, `Batch must contain 1-${MAX_BATCH_ITEMS} items`, 'INVALID_BATCH_MEDIA');
  }
  const serialized = JSON.stringify(rawItems);
  if (serialized.length > maxJsonBytes) {
    throw new HttpError(413, 'Batch upload payload too large', 'BATCH_TOO_LARGE');
  }

  return rawItems.map((raw, index) => {
    if (!raw || typeof raw !== 'object') {
      throw new HttpError(400, `Invalid item at index ${index}`, 'INVALID_BATCH_MEDIA');
    }
    const item = raw as Record<string, unknown>;
    const path = typeof item.path === 'string' ? item.path.trim().replace(/^\/+/, '') : '';
    const base64 = typeof item.base64 === 'string' ? item.base64.trim() : '';
    const contentType = typeof item.contentType === 'string'
      ? item.contentType.split(';')[0].trim().toLowerCase() : '';
    if (!path || path.length > 400 || path.includes('\\') || path.split('/').some(p => p === '.' || p === '..')) {
      throw new HttpError(400, `Invalid object path at index ${index}`, 'INVALID_OBJECT_KEY');
    }
    if (!IMAGE_TYPES.has(contentType)) {
      throw new HttpError(415, `Invalid image type at index ${index}`, 'INVALID_IMAGE_TYPE');
    }
    const ownerSegment = storageOwnerSegment(path);
    if (!ownerSegment) {
      throw new HttpError(400, `Invalid object key at index ${index}`, 'INVALID_OBJECT_KEY');
    }
    if (session.role === 'club' && ownerSegment !== session.userId) {
      throw new HttpError(403, 'You do not have access to this resource', 'FORBIDDEN_RESOURCE');
    }
    // base64 膨胀约 4/3，先做上界拦截，避免超大字符串解码耗尽内存
    if (!base64 || base64.length > Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 16) {
      throw new HttpError(413, `Image exceeds 10 MiB at index ${index}`, 'IMAGE_TOO_LARGE');
    }
    const bytes = decodeBase64ToBytes(base64);
    if (!bytes.byteLength || bytes.byteLength > MAX_IMAGE_BYTES) {
      throw new HttpError(413, `Image exceeds 10 MiB at index ${index}`, 'IMAGE_TOO_LARGE');
    }
    return { path, base64, contentType };
  });
}

/** 有界并发池，保序返回结果 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const poolSize = Math.min(Math.max(1, limit), items.length);
  const runners = Array.from({ length: poolSize }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

export async function processBatchMedia(
  env: Env,
  items: readonly BatchMediaItem[],
  actor: SessionPrincipal,
  requestId: string,
  request: Request,
  waitUntil: (promise: Promise<unknown>) => void,
): Promise<BatchMediaResult[]> {
  if (!env.REGISTRATION_MEDIA) {
    throw new HttpError(503, '媒体存储尚未启用，请先在 Cloudflare 账户中开通 R2', 'MEDIA_STORAGE_UNAVAILABLE');
  }
  return mapWithConcurrency(items, R2_CONCURRENCY, async (item, index) => {
    const key = `${BUCKET}/${item.path}`;
    try {
      const bytes = decodeBase64ToBytes(item.base64);
      await env.REGISTRATION_MEDIA!.put(key, bytes, {
        httpMetadata: { contentType: item.contentType, cacheControl: 'private, max-age=300' },
        customMetadata: { uploadedBy: actor.userId, actorRole: actor.role },
      });
      waitUntil(audit(env, requestId, request, actor, 'storage.put', BUCKET, key, {
        bytes: bytes.byteLength, mime: item.contentType, batch: true,
      }));
      return {
        index,
        path: item.path,
        publicUrl: `/api/storage/${BUCKET}/object/${encodeObjectPath(item.path)}`,
        ok: true,
      };
    } catch (error: any) {
      return { index, path: item.path, ok: false, error: error?.message || 'R2 put failed' };
    }
  });
}
