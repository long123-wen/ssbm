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

export const MAX_MUSIC_BYTES = 20 * 1024 * 1024;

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

/**
 * 上传音乐文件。
 * 失败时抛中文错误，由调用方展示给用户。
 */
export async function uploadEventMusic(
  file: File,
  clubId: string,
  competitionId: string,
  eventId: string,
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
  const { error } = await supabase.storage
    .from('athlete-avatars')
    .upload(path, file, { upsert: true, contentType: musicContentType(file) });
  if (error) {
    throw new Error(error.message || '音乐上传失败，请重试');
  }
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
