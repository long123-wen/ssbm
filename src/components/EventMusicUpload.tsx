import { useRef, useState } from 'react';
import { Music, Upload, Trash2, Loader2, CheckCircle2, FileAudio } from 'lucide-react';
import {
  ACCEPTED_MUSIC_ATTR,
  formatMusicSize,
  musicPublicUrl,
  removeEventMusic,
  uploadEventMusic,
} from '@/lib/eventMusic';
import { Button } from '@/components/ui/button';

interface Props {
  clubId: string;
  competitionId: string;
  eventId: string;
  eventName: string;
  /** 已上传音乐的 R2 相对路径 */
  value?: string | null;
  /** 上传成功回调（传相对路径） */
  onChange: (path: string | null, fileName?: string) => void;
  disabled?: boolean;
  /** 紧凑模式：用于清单条目里的行内展示 */
  compact?: boolean;
}

/**
 * 自备音乐上传控件（花样类项目伴奏）。
 *
 * - 未上传：显示「选择音乐文件」按钮，支持 MP3/WAV/M4A/AAC/OGG/FLAC，最大 20MB
 * - 已上传：显示文件名 + 大小 + 试听 + 替换 + 删除
 * - 上传中：按钮置灰并显示 loading
 */
export function EventMusicUpload({
  clubId, competitionId, eventId, eventName,
  value, onChange, disabled, compact,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [fileName, setFileName] = useState<string>('');
  const [error, setError] = useState<string>('');

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    setUploading(true);
    try {
      const result = await uploadEventMusic(file, clubId, competitionId, eventId);
      // 替换时清掉旧文件，避免 R2 里堆积无用音频
      if (value && value !== result.path) await removeEventMusic(value);
      setFileName(result.fileName);
      onChange(result.path, result.fileName);
    } catch (err: any) {
      setError(err?.message || '音乐上传失败，请重试');
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const handleRemove = async () => {
    setError('');
    await removeEventMusic(value);
    setFileName('');
    onChange(null);
  };

  const audioUrl = value ? musicPublicUrl(value) : '';

  if (compact) {
    return (
      <div className="flex items-center gap-2 flex-wrap">
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED_MUSIC_ATTR}
          className="hidden"
          onChange={e => handleFile(e.target.files?.[0])}
        />
        {value ? (
          <>
            <span className="inline-flex items-center gap-1.5 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2.5 py-1">
              <CheckCircle2 className="w-3.5 h-3.5" />
              {fileName || '音乐已上传'}
            </span>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={disabled || uploading}
              className="text-xs text-blue-600 hover:text-blue-700 disabled:opacity-40"
            >
              替换
            </button>
            <button
              type="button"
              onClick={handleRemove}
              disabled={disabled || uploading}
              className="text-xs text-red-500 hover:text-red-600 disabled:opacity-40 inline-flex items-center gap-0.5"
            >
              <Trash2 className="w-3 h-3" />删除
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={disabled || uploading}
            className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full border border-dashed border-violet-300 text-violet-600 hover:bg-violet-50 disabled:opacity-40"
          >
            {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            {uploading ? '上传中...' : '上传音乐'}
          </button>
        )}
        {error && <span className="text-xs text-red-500">{error}</span>}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-violet-200 bg-violet-50/60 p-4">
      <div className="flex items-center gap-2 mb-1">
        <Music className="w-4 h-4 text-violet-600" />
        <span className="text-sm font-medium text-violet-800">需自备伴奏音乐</span>
      </div>
      <p className="text-xs text-violet-600/80 mb-3">
        「{eventName}」需要上传本队的伴奏音乐，支持 MP3 / WAV / M4A / AAC / OGG / FLAC，单个文件不超过 20MB
      </p>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED_MUSIC_ATTR}
        className="hidden"
        onChange={e => handleFile(e.target.files?.[0])}
      />
      {value ? (
        <div className="flex items-center gap-3 rounded-lg bg-white border border-violet-100 px-3 py-2.5">
          <FileAudio className="w-5 h-5 text-violet-500 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="text-sm text-slate-700 truncate">{fileName || '已上传的音乐文件'}</div>
            <div className="text-xs text-slate-400">{value}</div>
          </div>
          {audioUrl && (
            <audio src={audioUrl} controls preload="none" className="h-8 max-w-[180px]" />
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled || uploading}
            onClick={() => inputRef.current?.click()}
            className="shrink-0 text-xs"
          >
            {uploading ? '上传中...' : '替换'}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled || uploading}
            onClick={handleRemove}
            className="shrink-0 text-red-500 hover:text-red-600 hover:bg-red-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </Button>
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          disabled={disabled || uploading}
          onClick={() => inputRef.current?.click()}
          className="w-full border-dashed border-violet-300 text-violet-700 hover:bg-violet-50"
        >
          {uploading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Upload className="w-4 h-4 mr-2" />}
          {uploading ? '音乐上传中...' : '选择音乐文件'}
        </Button>
      )}
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
    </div>
  );
}
