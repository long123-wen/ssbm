import { useState, useRef, useCallback } from 'react';
import {
  Upload, FileSpreadsheet, ImagePlus, Download, CheckCircle2, XCircle,
  Loader2, Users, AlertTriangle,
} from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { supabase } from '@/lib/supabase';
import { athleteStore } from '@/lib/store';
import { compressImageFile } from '@/lib/imageCompress';
import { extractSheetPhotosDetailed, EXTERNAL_IMAGE_PREFIX } from '@/lib/xlsxPhotos';
import {
  parseAthletesWorkbook, matchImagesByFileName, dataUrlToBlob,
  buildTemplateWorkbook, findDuplicateIdCards,
  classifyExternalImages, replaceExternalImages,
  type ParsedAthlete,
} from '@/lib/athleteBatchImport';
import { CenterAlert } from '@/components/CenterAlert';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clubId: string;
  competitionId: string;
  teamProfileId: string;
  onDone?: (count: number) => void;
}

type Stage = 'pick' | 'preview' | 'uploading';

/** 单次导入上限：后端通用 data API 的 payload 上限是 200 行（INVALID_PAYLOAD） */
const MAX_ROWS = 200;

export default function ClubAthleteBatchDialog({
  open, onOpenChange, clubId, competitionId, teamProfileId, onDone,
}: Props) {
  const [stage, setStage] = useState<Stage>('pick');
  const [rows, setRows] = useState<ParsedAthlete[]>([]);
  const [parseHint, setParseHint] = useState('');
  const [photoNote, setPhotoNote] = useState('');
  const [excelName, setExcelName] = useState('');
  const [extraImages, setExtraImages] = useState<Array<{ name: string; dataUrl: string }>>([]);
  const [unmatchedFiles, setUnmatchedFiles] = useState<string[]>([]);
  const [progress, setProgress] = useState(0);
  const [progressText, setProgressText] = useState('');
  const [alert, setAlert] = useState('');
  const [busy, setBusy] = useState(false);
  const excelInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setStage('pick');
    setRows([]); setParseHint(''); setExcelName(''); setPhotoNote('');
    setExtraImages([]); setUnmatchedFiles([]);
    setProgress(0); setProgressText(''); setAlert(''); setBusy(false);
  };

  const handleClose = (next: boolean) => {
    if (busy) return;
    if (!next) reset();
    onOpenChange(next);
  };

  // ---------- 解析 Excel（含内嵌图片）----------
  const handleExcel = useCallback(async (file: File) => {
    setBusy(true); setAlert('');
    try {
      const buffer = await file.arrayBuffer();
      const photoResult = await extractSheetPhotosDetailed(file);
      setPhotoNote(photoResult.note);
      const result = parseAthletesWorkbook(buffer, photoResult.photos);
      if (!result.rows.length) {
        setAlert(result.headerHint || '没有解析到任何运动员数据，请检查表格格式');
        setBusy(false);
        return;
      }
      if (result.rows.length > MAX_ROWS) {
        setAlert(`单次最多导入 ${MAX_ROWS} 人，当前解析到 ${result.rows.length} 人，请拆分后分批导入`);
        setBusy(false);
        return;
      }
      // 同一批次内身份证重复会被数据库唯一约束拒绝，提前标出来
      const dupIndexes = findDuplicateIdCards(result.rows);
      let mergedRows = result.rows.map(r => dupIndexes.has(r.rowIndex)
        ? { ...r, errors: [...r.errors, '身份证号在本表中重复'] }
        : r);

      // WPS 在线表格的图片是云端外链（不在文件内），浏览器受 CORS 限制取不到，
      // 交给服务端代为下载并存入本系统 R2
      let finalRows = mergedRows;
      if (photoResult.externalUrls.length) {
        const { avatarUrls, idCardUrls } = classifyExternalImages(mergedRows, EXTERNAL_IMAGE_PREFIX);
        setPhotoNote(`正在从 WPS 云端转存 ${photoResult.externalUrls.length} 张图片...`);
        const mapping: Record<string, string> = {};
        try {
          if (avatarUrls.length) {
            Object.assign(mapping, await athleteStore.fetchExternalImages(avatarUrls, 'avatar'));
          }
          if (idCardUrls.length) {
            Object.assign(mapping, await athleteStore.fetchExternalImages(idCardUrls, 'idcard'));
          }
        } catch (err: any) {
          setAlert('图片转存失败：' + (err?.message || '未知错误') + '。可改用「追加图片」按钮手动上传。');
          setBusy(false);
          return;
        }
        finalRows = replaceExternalImages(mergedRows, EXTERNAL_IMAGE_PREFIX, mapping);
        const failed = photoResult.externalUrls.length - Object.keys(mapping).length;
        setPhotoNote(failed > 0
          ? `已转存 ${Object.keys(mapping).length} 张图片，${failed} 张失败（可改用「追加图片」按钮补传）`
          : `已从 WPS 云端转存 ${Object.keys(mapping).length} 张图片`);
      }

      setRows(finalRows);
      setParseHint(result.headerHint);
      setExcelName(file.name);
      setStage('preview');
    } catch (err: any) {
      setAlert('解析失败：' + (err?.message || '文件格式无法识别'));
    } finally {
      setBusy(false);
    }
  }, []);

  // ---------- 追加图片文件并匹配 ----------
  const handleImages = useCallback(async (files: FileList | null) => {
    if (!files || !files.length) return;
    setBusy(true);
    try {
      const list: Array<{ name: string; dataUrl: string }> = [];
      for (const file of Array.from(files)) {
        if (!/^image\//.test(file.type)) continue;
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error('read failed'));
          reader.readAsDataURL(file);
        });
        list.push({ name: file.name, dataUrl });
      }
      if (!list.length) { setAlert('没有识别到图片文件'); setBusy(false); return; }
      const merged = [...extraImages, ...list];
      const matched = matchImagesByFileName(rows, merged);
      setRows(matched.rows);
      setExtraImages(merged);
      setUnmatchedFiles(matched.unmatchedFiles);
    } catch (err: any) {
      setAlert('图片读取失败：' + (err?.message || '未知错误'));
    } finally {
      setBusy(false);
    }
  }, [rows, extraImages]);

  // ---------- 下载模板 ----------
  const handleDownloadTemplate = () => {
    const blob = buildTemplateWorkbook();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '运动员批量导入模板.xlsx';
    a.click();
    URL.revokeObjectURL(url);
  };

  // ---------- 提交导入 ----------
  const handleImport = async () => {
    const valid = rows.filter(r => r.errors.length === 0);
    if (!valid.length) { setAlert('没有可导入的有效数据'); return; }
    setBusy(true); setStage('uploading'); setProgress(0);
    try {
      // 1) 先批量上传图片，拿到 URL
      const avatarUrls: string[] = [];
      const idCardUrls: string[] = [];
      for (let i = 0; i < valid.length; i++) {
        const r = valid[i];
        const base = `${clubId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        try {
          if (r.avatarDataUrl) {
            const blob = await compressImageFile(dataUrlToBlob(r.avatarDataUrl));
            const ext = blob.type === 'image/png' ? 'png' : 'jpg';
            const path = `${base}.${ext}`;
            const { error } = await supabase.storage.from('athlete-avatars')
              .upload(path, blob, { upsert: true, contentType: blob.type || 'image/jpeg' });
            if (error) throw error;
            avatarUrls.push(supabase.storage.from('athlete-avatars').getPublicUrl(path).data.publicUrl);
          } else avatarUrls.push('');
        } catch { avatarUrls.push(''); }
        try {
          if (r.idCardDataUrl) {
            const blob = await compressImageFile(dataUrlToBlob(r.idCardDataUrl), 1200, 0.85);
            const ext = blob.type === 'image/png' ? 'png' : 'jpg';
            const path = `idcard/${clubId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
            const { error } = await supabase.storage.from('athlete-avatars')
              .upload(path, blob, { upsert: true, contentType: blob.type || 'image/jpeg' });
            if (error) throw error;
            idCardUrls.push(supabase.storage.from('athlete-avatars').getPublicUrl(path).data.publicUrl);
          } else idCardUrls.push('');
        } catch { idCardUrls.push(''); }
        setProgress(Math.round(((i + 1) / valid.length) * 60));
        setProgressText(`上传图片 ${i + 1}/${valid.length}`);
      }

      // 2) 批量写入数据库（store.batchCreate 内部按后端 200 行上限自动分批）
      setProgressText('写入数据库...');
      setProgress(70);
      await athleteStore.batchCreate(valid.map((r, i) => ({
        clubId, competitionId, teamProfileId,
        name: r.name, gender: r.gender, birthDate: r.birthDate, idCard: r.idCard,
        avatarUrl: avatarUrls[i] || undefined,
        idCardPhoto: idCardUrls[i] || undefined,
      } as any)));

      setProgress(100);
      setProgressText(`完成，成功导入 ${valid.length} 名运动员`);
      if (onDone) onDone(valid.length);
      setTimeout(() => { handleClose(false); }, 900);
    } catch (err: any) {
      setAlert('导入失败：' + (err?.message || err?.details || '未知错误'));
      setStage('preview');
    } finally {
      setBusy(false);
    }
  };

  const validRows = rows.filter(r => r.errors.length === 0);
  const errorRows = rows.filter(r => r.errors.length > 0);
  const withAvatar = validRows.filter(r => r.avatarDataUrl).length;
  const withIdCard = validRows.filter(r => r.idCardDataUrl).length;

  return (
    <>
      <Dialog open={open} onOpenChange={handleClose}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-3xl max-h-[92vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Users className="w-4 h-4 text-primary" />批量上传运动员
            </DialogTitle>
            <DialogDescription>
              上传 Excel 名单即可一次性导入多人；免冠照、身份证照片可直接内嵌在表格里，也可在下方单独选择图片按姓名或身份证号自动匹配。
            </DialogDescription>
          </DialogHeader>

          {/* ---------- 步骤 1：选择文件 ---------- */}
          {stage === 'pick' && (
            <div className="space-y-4 py-2">
              <div
                onClick={() => excelInputRef.current?.click()}
                className="cursor-pointer rounded-xl border-2 border-dashed border-border hover:border-primary/40 hover:bg-primary/5 transition-colors py-10 px-6 text-center"
              >
                <div className="mx-auto w-14 h-14 rounded-2xl bg-primary/5 flex items-center justify-center mb-3">
                  <FileSpreadsheet className="w-7 h-7 text-primary" />
                </div>
                <p className="text-sm font-medium text-foreground">点击选择 Excel 名单文件</p>
                <p className="text-xs text-muted-foreground mt-1">支持 .xlsx / .xls，列顺序不限，自动识别表头</p>
                <input
                  ref={excelInputRef} type="file" accept=".xlsx,.xls" className="hidden"
                  onChange={e => { const f = e.target.files?.[0]; if (f) handleExcel(f); e.target.value = ''; }}
                />
              </div>

              <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5">
                <p className="text-xs font-medium text-amber-800 mb-2">表格格式说明</p>
                <ul className="text-xs text-amber-700 space-y-1 leading-relaxed">
                  <li>• 必需列：<b>姓名</b>、<b>身份证号</b>（性别与出生日期会从身份证号自动推算）</li>
                  <li>• 可选列：性别、出生日期（填写后优先使用填写的值）</li>
                  <li>• 图片列：免冠照片、身份证照片（把图片直接插进表格对应单元格即可）</li>
                  <li>• 身份证号填错或缺失的行会被标红并跳过，不影响其他人的导入</li>
                </ul>
                <Button variant="outline" size="sm" onClick={handleDownloadTemplate} className="mt-2.5 gap-1.5 h-8 border-amber-300 text-amber-800 hover:bg-amber-100">
                  <Download className="w-3.5 h-3.5" />下载 Excel 模板
                </Button>
              </div>
            </div>
          )}

          {/* ---------- 步骤 2：预览 ---------- */}
          {stage === 'preview' && (
            <div className="flex-1 min-h-0 flex flex-col gap-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="gap-1 bg-muted">
                  <FileSpreadsheet className="w-3 h-3" />{excelName}
                </Badge>
                <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200">可导入 {validRows.length} 人</Badge>
                {errorRows.length > 0 && (
                  <Badge className="bg-red-50 text-red-700 border-red-200">有问题 {errorRows.length} 人</Badge>
                )}
                {withAvatar > 0 && <Badge className="bg-primary/5 text-primary border-primary/25">免冠照 {withAvatar}</Badge>}
                {withIdCard > 0 && <Badge className="bg-violet-50 text-violet-700 border-violet-200">身份证照 {withIdCard}</Badge>}
                {parseHint && <span className="text-xs text-muted-foreground">{parseHint}</span>}
              </div>

              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => imageInputRef.current?.click()} className="gap-1.5 h-8">
                  <ImagePlus className="w-3.5 h-3.5" />追加图片（按姓名/身份证号自动匹配）
                </Button>
                <input
                  ref={imageInputRef} type="file" accept="image/*" multiple className="hidden"
                  onChange={e => { handleImages(e.target.files); e.target.value = ''; }}
                />
                {unmatchedFiles.length > 0 && (
                  <span className="text-xs text-amber-600">未匹配 {unmatchedFiles.length} 个图片（{unmatchedFiles.slice(0, 3).join('、')}）</span>
                )}
              </div>

              {photoNote && (
                <div className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed ${
                  withAvatar + withIdCard > 0
                    ? 'border-primary/25 bg-primary/5 text-primary'
                    : 'border-amber-200 bg-amber-50/70 text-amber-800'
                }`}>
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
                  <span>{photoNote}</span>
                </div>
              )}

              <div className="flex-1 min-h-0 overflow-auto rounded-xl border border-border">
                <table className="w-full text-xs min-w-[720px]">
                  <thead className="bg-muted sticky top-0 z-10">
                    <tr>
                      {['姓名', '性别', '出生日期', '身份证号', '免冠照', '身份证照', '状态'].map(h => (
                        <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {rows.map(r => (
                      <tr key={r.rowIndex} className={r.errors.length ? 'bg-red-50/50' : ''}>
                        <td className="px-3 py-2 text-foreground font-medium whitespace-nowrap">{r.name || '—'}</td>
                        <td className="px-3 py-2 text-muted-foreground">{r.gender === 'male' ? '男' : '女'}</td>
                        <td className="px-3 py-2 text-muted-foreground whitespace-nowrap">{r.birthDate || '—'}</td>
                        <td className="px-3 py-2 text-muted-foreground font-mono whitespace-nowrap">{r.idCard ? `${r.idCard.slice(0, 6)}********${r.idCard.slice(-4)}` : '—'}</td>
                        <td className="px-3 py-2">
                          {r.avatarDataUrl
                            ? <img src={r.avatarDataUrl} alt="" className="w-8 h-8 rounded object-cover border border-border" />
                            : <span className="text-muted-foreground">无</span>}
                        </td>
                        <td className="px-3 py-2">
                          {r.idCardDataUrl
                            ? <img src={r.idCardDataUrl} alt="" className="w-8 h-8 rounded object-cover border border-border" />
                            : <span className="text-muted-foreground">无</span>}
                        </td>
                        <td className="px-3 py-2">
                          {r.errors.length === 0
                            ? <span className="inline-flex items-center gap-1 text-emerald-600"><CheckCircle2 className="w-3.5 h-3.5" />可导入</span>
                            : <span className="inline-flex items-start gap-1 text-red-600 max-w-[220px]"><XCircle className="w-3.5 h-3.5 shrink-0 mt-px" />{r.errors[0]}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ---------- 步骤 3：上传中 ---------- */}
          {stage === 'uploading' && (
            <div className="py-10 space-y-4">
              <div className="flex justify-center">
                <Loader2 className="w-10 h-10 text-primary animate-spin" />
              </div>
              <div className="text-center">
                <p className="text-sm font-medium text-foreground">{progressText || '正在导入...'}</p>
                <p className="text-xs text-muted-foreground mt-1">请勿关闭窗口</p>
              </div>
              <Progress value={progress} className="w-full" />
              <p className="text-center text-xs text-muted-foreground">共 {validRows.length} 名运动员</p>
            </div>
          )}

          <DialogFooter className="shrink-0">
            {stage === 'preview' && (
              <>
                <Button variant="outline" onClick={() => { reset(); setStage('pick'); }} disabled={busy}>重新选择文件</Button>
                <Button onClick={handleImport} disabled={busy || !validRows.length} className="gap-1.5 bg-primary hover:bg-primary text-primary-foreground">
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                  确认导入 {validRows.length} 人
                </Button>
              </>
            )}
            {stage === 'pick' && (
              <Button variant="outline" onClick={() => handleClose(false)}>取消</Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CenterAlert open={!!alert} message={alert} onClose={() => setAlert('')} />
    </>
  );
}
