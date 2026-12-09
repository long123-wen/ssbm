/**
 * 自备音乐上传（花样类项目伴奏）。
 *
 * 存储位置：R2 `REGISTRATION_MEDIA` 桶，路径约定
 *   event-music/<clubId>/<competitionId>/<eventId>/<时间戳>-<随机>.mp3
 * 归属校验：后端按路径第二段（clubId）判定归属，只有本队或管理员可读写。
 *
 * 数据库字段：registrations.music_url 存「相对路径」（不含桶名），
 * 前端访问时拼成 https://<host>/storage/athlete-avatars/object/<相对路径>。
 */
import { supabase } from '@/lib/supabase';

export const MAX_MUSIC_BYTES = 24 * 1024 * 1024;

/** 允许的音乐格式：MP3 / WAV / M4A / AAC / OGG / FLAC */
export const ACCEPTED_MUSIC_EXTENSIONS = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'];

export const ACCEPTED_MUSIC_ATTR = ACCEPTED_MUSIC_EXTENSIONS.map(ext => `.${ext}`).join(',');

/** 扩展名 → Content-Type（部分浏览器对 .m4a/.aac 不给正确 MIME，需要手动补） */
const MIME_BY_EXTENSION: Record<string, string> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
};

export function musicFileExtension(fileName: string): string {
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  return ACCEPTED_MUSIC_EXTENSIONS.includes(ext) ? ext : 'mp3';
}

export function musicContentType(file: File): string {
  const ext = musicFileExtension(file.name);
  if (file.type && file.type.startsWith('audio/')) return file.type;
  return MIME_BY_EXTENSION[ext] || 'audio/mpeg';
}

/** 生成 R2 相对路径：event-music/<clubId>/<competitionId>/<eventId>/<file> */
export function buildMusicPath(clubId: string, competitionId: string, eventId: string, fileName: string): string {
  const ext = musicFileExtension(fileName);
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
  return `event-music/${clubId}/${competitionId}/${eventId}/${unique}`;
}

/** 由相对路径拼出可访问的完整 URL（浏览器 <audio> 需要） */
export function musicPublicUrl(relativePath: string): string {
  if (!relativePath) return '';
  if (/^https?:\/\//i.test(relativePath)) return relativePath;
  return supabase.storage.from('athlete-avatars').getPublicUrl(relativePath).data.publicUrl;
}

export interface MusicUploadResult {
  /** R2 相对路径，写入 registrations.music_url */
  path: string;
  /** 可直接播放/下载的 URL */
  url: string;
  fileName: string;
  size: number;
}

/** 每片大小：256KB。单连接被限速到约 16KB/s，切成多片并发可数倍提速。 */
const PART_BYTES = 256 * 1024;
/** 并发上传的片数上限。 */
const MAX_CONCURRENCY = 6;

/**
 * 上传音乐文件（分片并发）。
 *
 * 线上实测单条 HTTP 连接上行被限速到约 10-16KB/s，1MB 文件要 60s+ 必然超时；
 * 但 4 路并发上传 1MB 仅 6s。故把文件切成 256KB 的片并发上传，全部到位后
 * 调后端合并端点拼成最终对象。进度按已完成字节数汇总。
 *
 * 失败时抛中文错误，由调用方展示给用户。
 */
export async function uploadEventMusic(
  file: File,
  clubId: string,
  competitionId: string,
  eventId: string,
  onProgress?: (percent: number) => void,
): Promise<MusicUploadResult> {
  if (!clubId || !competitionId || !eventId) throw new Error('音乐上传参数不完整，请刷新页面后重试');
  const ext = musicFileExtension(file.name);
  if (!ACCEPTED_MUSIC_EXTENSIONS.includes(ext)) {
    throw new Error('只支持 MP3、WAV、M4A、AAC、OGG、FLAC 格式的音乐文件');
  }
  if (!file.size) throw new Error('音乐文件为空，请重新选择');
  if (file.size > MAX_MUSIC_BYTES) {
    throw new Error(`音乐文件不能超过 ${Math.floor(MAX_MUSIC_BYTES / 1024 / 1024)}MB`);
  }
  const path = buildMusicPath(clubId, competitionId, eventId, file.name);
  const mime = musicContentType(file);
  const bucket = supabase.storage.from('athlete-avatars');

  // 小于 1 片的文件直接单发，避免无谓的合并开销。
  if (file.size <= PART_BYTES) {
    const { error } = await bucket.upload(path, file, { upsert: true, contentType: mime }, onProgress);
    if (error) throw new Error(error.message || '音乐上传失败，请重试');
    return { path, url: musicPublicUrl(path), fileName: file.name, size: file.size };
  }

  const parts = Math.ceil(file.size / PART_BYTES);
  const uploadId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  const completedBytes: number[] = new Array(parts).fill(0);
  const reportProgress = () => {
    if (!onProgress) return;
    const done = completedBytes.reduce((sum, v) => sum + v, 0);
    onProgress(Math.min(99, Math.round((done / file.size) * 100)));
  };

  // 分片切片。
  const slices: Blob[] = [];
  for (let i = 0; i < parts; i++) {
    slices.push(file.slice(i * PART_BYTES, Math.min((i + 1) * PART_BYTES, file.size)));
  }

  // 并发池：最多 MAX_CONCURRENCY 片同时在传。
  let cursor = 0;
  const worker = async () => {
    while (cursor < parts) {
      const index = cursor++;
      const { error } = await bucket.uploadPart(path, slices[index], uploadId, index, mime);
      if (error) throw new Error(`音乐分片 ${index + 1}/${parts} 上传失败：${error.message || '请重试'}`);
      completedBytes[index] = slices[index].size;
      reportProgress();
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENCY, parts) }, () => worker()));
  } catch (err) {
    // 并发池抛错后，其它 worker 可能仍在进行；等它们结束再统一失败，避免中途残留。
    await Promise.allSettled(Array.from({ length: MAX_CONCURRENCY }, () => worker()));
    throw err;
  }

  onProgress?.(99);
  const { error: completeError, data } = await bucket.completeUpload(path, uploadId, parts, file.size, mime);
  if (completeError) {
    throw new Error(completeError.message || '音乐合并失败，请重试');
  }
  onProgress?.(100);
  return { path, url: musicPublicUrl(path), fileName: file.name, size: file.size };
}

/**
 * 删除已上传的音乐文件（替换或取消时清理旧文件）。
 * 失败只记录日志，不阻断主流程。
 */
export async function removeEventMusic(relativePath: string | undefined | null): Promise<void> {
  if (!relativePath) return;
  try {
    const path = relativePath.replace(/^https?:\/\//i, '').includes('/object/')
      ? decodeURIComponent(new URL(relativePath).pathname.split('/object/')[1] || '')
      : relativePath;
    if (!path) return;
    await supabase.storage.from('athlete-avatars').remove([path]);
  } catch (error) {
    console.warn('删除旧音乐文件失败:', error);
  }
}

/** 人类可读的文件大小 */
export function formatMusicSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
