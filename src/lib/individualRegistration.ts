import { apiWorkflow } from '@/lib/supabase';
import { compressImageFile } from '@/lib/imageCompress';

export type IndividualPhotoKind = 'avatar' | 'idcard';

export interface IndividualRegistrationInput {
  competitionId: string;
  name: string;
  gender: 'male' | 'female';
  birthDate: string;
  idCard: string;
  phone: string;
  avatarUrl: string;
  idCardPhoto: string;
  agreed: boolean;
  items: Array<{ eventId: string; groupId: string }>;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(blob);
  });
}

export async function uploadIndividualPhoto(
  competitionId: string,
  kind: IndividualPhotoKind,
  file: File,
): Promise<string> {
  if (file.size > 10 * 1024 * 1024) throw new Error('图片不能超过 10 MB');
  const compressed = await compressImageFile(file, kind === 'idcard' ? 1200 : 480, kind === 'idcard' ? 0.85 : 0.82);
  if (compressed.size > 3 * 1024 * 1024) throw new Error('图片压缩后仍过大，请换一张图片');
  const base64 = await blobToBase64(compressed);
  const { data, error } = await apiWorkflow<{ url: string }>(
    '/individual/photo',
    { competitionId, kind, base64, contentType: compressed.type || 'image/jpeg' },
    { timeoutMs: 60_000 },
  );
  if (error || !data?.url) throw error || new Error('照片上传失败，请重试');
  return data.url;
}

export async function submitIndividualRegistration(input: IndividualRegistrationInput): Promise<{ created: number; registrationIds: string[] }> {
  const { data, error } = await apiWorkflow<{ created: number; registrationIds: string[] }>(
    '/individual/register',
    input,
    { timeoutMs: 120_000 },
  );
  if (error || !data) throw error || new Error('提交报名失败，请重试');
  return data;
}

export interface IndividualQueryResult {
  found: boolean;
  name: string;
  idCardMasked: string;
  phoneMasked: string;
  records: Array<{
    competitionId: string;
    competitionName: string;
    startDate: string | null;
    endDate: string | null;
    items: Array<{
      registrationId: string;
      eventName: string;
      groupName: string;
      status: string;
      statusLabel: string;
      rejectReason: string | null;
      createdAt: string;
    }>;
  }>;
}

/** 读取个人报名一体开关；读取失败时抛出错误，由调用方决定兜底展示，避免误判状态 */
export async function getIndividualChannelEnabled(): Promise<boolean> {
  const { data, error } = await apiWorkflow<{ enabled: boolean }>('/individual/config');
  if (error || !data) throw error || new Error('读取个人报名通道状态失败');
  return data.enabled === true;
}

export async function setIndividualChannelEnabled(enabled: boolean): Promise<void> {
  const { error } = await apiWorkflow('/admin/individual-channel', { enabled }, { method: 'PUT' });
  if (error) throw error;
}

export async function queryIndividualRegistration(idCard: string, phone: string): Promise<IndividualQueryResult> {
  const { data, error } = await apiWorkflow<IndividualQueryResult>(
    '/individual/query',
    { idCard: idCard.trim().toUpperCase(), phone: phone.trim() },
    { timeoutMs: 60_000 },
  );
  if (error || !data) throw error || new Error('查询失败，请稍后重试');
  return data;
}

export function extractIndividualIdCardInfo(idCard: string): { birthDate: string; gender: 'male' | 'female' } | null {
  if (!/^\d{17}[\dXx]$/.test(idCard)) return null;
  const birthDate = `${idCard.slice(6, 10)}-${idCard.slice(10, 12)}-${idCard.slice(12, 14)}`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || Number.isNaN(Date.parse(birthDate))) return null;
  const gender = Number(idCard[16]) % 2 === 1 ? 'male' : 'female';
  return { birthDate, gender };
}
