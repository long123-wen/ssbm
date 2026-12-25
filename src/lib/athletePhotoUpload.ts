/**
 * 批量导入运动员照片高速上传
 *
 * 提速三层：
 *  1) 有界并发压缩 + 相同图片去重（不重复编码、不重复上传）
 *  2) 每 12 张打包成 1 次 /api/media/batch-upload 请求，3 路并发
 *  3) 单项失败或旧版接口不可用时自动降级为单张并发 PUT
 */
import { supabase } from './supabase';
import { athleteStore } from './store';
import { compressImageFile } from './imageCompress';
import { dataUrlToBlob, type ParsedAthlete } from './athleteBatchImport';

export interface PhotoTask {
  key: string;
  rowIndex: number;
  kind: 'avatar' | 'idcard';
  dataUrl: string;
  name: string;
}

export interface CompressedPhoto {
  base64: string;
  contentType: string;
  ext: string;
}

export interface UploadItem {
  path: string;
  base64: string;
  contentType: string;
}

export const COMPRESS_CONCURRENCY = 6;
export const UPLOAD_BATCH_SIZE = 12;
export const UPLOAD_BATCH_CONCURRENCY = 3;
export const FALLBACK_CONCURRENCY = 6;

/** 有界并发池，保序返回结果 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const poolSize = Math.min(Math.max(1, limit), items.length);
  await Promise.all(Array.from({ length: poolSize }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index], index);
    }
  }));
  return results;
}

export function buildPhotoTasks(rows: readonly ParsedAthlete[]): PhotoTask[] {
  const tasks: PhotoTask[] = [];
  for (const r of rows) {
    if (r.avatarDataUrl) {
      tasks.push({ key: `${r.rowIndex}:avatar`, rowIndex: r.rowIndex, kind: 'avatar', dataUrl: r.avatarDataUrl, name: r.name });
    }
    if (r.idCardDataUrl) {
      tasks.push({ key: `${r.rowIndex}:idcard`, rowIndex: r.rowIndex, kind: 'idcard', dataUrl: r.idCardDataUrl, name: r.name });
    }
  }
  return tasks;
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('图片读取失败'));
    reader.readAsDataURL(blob);
  });
}

export async function compressPhoto(task: PhotoTask): Promise<CompressedPhoto> {
  const rawBlob = dataUrlToBlob(task.dataUrl);
  const blob = task.kind === 'avatar'
    ? await compressImageFile(rawBlob, 480, 0.82)
    : await compressImageFile(rawBlob, 1200, 0.85);
  const contentType = blob.type === 'image/png' ? 'image/png' : 'image/jpeg';
  return {
    base64: await blobToBase64(blob),
    contentType,
    ext: contentType === 'image/png' ? 'png' : 'jpg',
  };
}

export function buildObjectPath(clubId: string, task: PhotoTask, ext: string): string {
  const nonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}-${task.rowIndex}`;
  return task.kind === 'avatar'
    ? `${clubId}/${nonce}.${ext}`
    : `idcard/${clubId}/${nonce}.${ext}`;
}

/** 单张 PUT 降级（沿用原存储接口与归属规则） */
async function uploadSingle(path: string, compressed: CompressedPhoto): Promise<string> {
  const blob = dataUrlToBlob(`data:${compressed.contentType};base64,${compressed.base64}`);
  const { error } = await supabase.storage.from('athlete-avatars')
    .upload(path, blob, { upsert: true, contentType: compressed.contentType });
  if (error) throw error;
  return supabase.storage.from('athlete-avatars').getPublicUrl(path).data.publicUrl;
}

export async function uploadBatchAthletePhotos(
  rows: readonly ParsedAthlete[],
  clubId: string,
  onProgress?: (done: number, total: number) => void,
): Promise<Map<string, string>> {
  const tasks = buildPhotoTasks(rows);
  const urls = new Map<string, string>();
  if (!tasks.length) return urls;

  // 1) 并发压缩 + 相同图片去重（dataUrl 相同则只压缩一次）
  const compressCache = new Map<string, Promise<CompressedPhoto>>();
  const compressed = await mapWithConcurrency(tasks, COMPRESS_CONCURRENCY, async task => {
    let promise = compressCache.get(task.dataUrl);
    if (!promise) {
      promise = compressPhoto(task);
      compressCache.set(task.dataUrl, promise);
    }
    return { task, photo: await promise };
  });

  // 2) 相同图片内容只上传一份 R2 对象，多个 key 复用同一 URL
  const uniqueByContent = new Map<string, { path: string; photo: CompressedPhoto; keys: string[] }>();
  for (const { task, photo } of compressed) {
    const contentKey = `${task.kind}:${photo.base64}`;
    const existing = uniqueByContent.get(contentKey);
    if (existing) {
      existing.keys.push(task.key);
    } else {
      uniqueByContent.set(contentKey, {
        path: buildObjectPath(clubId, task, photo.ext),
        photo,
        keys: [task.key],
      });
    }
  }
  const uniqueItems = [...uniqueByContent.values()];
  const uploadItems: UploadItem[] = uniqueItems.map(x => ({
    path: x.path, base64: x.photo.base64, contentType: x.photo.contentType,
  }));

  let done = 0;
  const tick = () => { done += 1; onProgress?.(done, uploadItems.length); };
  const pathToUrl = new Map<string, string>();

  // 3) 12 张一批、3 路并发提交后端批量接口
  const chunks: UploadItem[][] = [];
  for (let i = 0; i < uploadItems.length; i += UPLOAD_BATCH_SIZE) {
    chunks.push(uploadItems.slice(i, i + UPLOAD_BATCH_SIZE));
  }
  await mapWithConcurrency(chunks, UPLOAD_BATCH_CONCURRENCY, async chunk => {
    try {
      const results = await athleteStore.batchUploadPhotos(chunk);
      const failed: UploadItem[] = [];
      for (const item of chunk) {
        const res = results.find(r => r.index === chunk.indexOf(item));
        if (res?.ok && res.publicUrl) {
          pathToUrl.set(item.path, res.publicUrl);
        } else {
          failed.push(item);
        }
        tick();
      }
      // 仅对失败项降级单张补传
      if (failed.length) {
        await mapWithConcurrency(failed, FALLBACK_CONCURRENCY, async item => {
          pathToUrl.set(item.path, await uploadSingle(item.path, {
            base64: item.base64, contentType: item.contentType,
            ext: item.contentType === 'image/png' ? 'png' : 'jpg',
          }));
        });
      }
    } catch {
      // 旧版后端或网络异常：整批降级为单张并发 PUT
      await mapWithConcurrency(chunk, FALLBACK_CONCURRENCY, async item => {
        try {
          pathToUrl.set(item.path, await uploadSingle(item.path, {
            base64: item.base64, contentType: item.contentType,
            ext: item.contentType === 'image/png' ? 'png' : 'jpg',
          }));
        } finally {
          tick();
        }
      });
    }
  });

  for (const item of uniqueItems) {
    const url = pathToUrl.get(item.path);
    if (url) for (const key of item.keys) urls.set(key, url);
  }
  return urls;
}
