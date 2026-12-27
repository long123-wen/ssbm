import { useState, useEffect, useRef } from 'react';
import QRCode from 'qrcode';
import { Plus, Edit2, Trash2, Calendar, MapPin, Clock, QrCode, Download, Copy, ImagePlus, X, Loader2, FileText, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Textarea } from '@/components/ui/textarea';
import { toast } from 'sonner';
import { competitionStore } from '@/lib/store';
import { supabase } from '@/lib/supabase';
import { compressImageFile } from '@/lib/imageCompress';
import { formatDeadlineValue, toDatetimeLocalValue, getCompetitionDisplayStatus } from '@/lib/deadline';
import { buildRegistrationUrl } from '@/lib/registrationLink';
import type { Competition, RegistrationStatus } from '@/types';

const statusMap: Record<RegistrationStatus, { label: string; color: string }> = {
  draft: { label: '草稿', color: 'bg-muted text-muted-foreground' },
  open: { label: '报名中', color: 'bg-successbg text-successfg' },
  closed: { label: '已截止', color: 'bg-warningbg text-warningfg' },
  completed: { label: '已结束', color: 'bg-primary/10 text-primary' },
};

const emptyForm: Omit<Competition, 'id' | 'createdAt' | 'updatedAt'> = {
  name: '', subtitle: '', venue: '', startDate: '', endDate: '',
  registrationDeadline: '', status: 'draft', description: '', logoUrl: '', regulationPdfUrl: '',
};

export default function AdminCompetitions({ activeComp }: { activeComp?: Competition; }) {
  const [list, setList] = useState<Competition[]>([]);
  const [open, setOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState({ ...emptyForm });
  const [deleteId, setDeleteId] = useState<string | null>(null);
  // 赛事专属报名二维码
  const [qrComp, setQrComp] = useState<Competition | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrLoading, setQrLoading] = useState(false);
  // 赛事图片上传
  const [logoUploading, setLogoUploading] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);
  // 竞赛规程 PDF 上传（管理员专属）
  const [pdfUploading, setPdfUploading] = useState(false);
  const pdfInputRef = useRef<HTMLInputElement>(null);

  const load = () => competitionStore.getAll().then(setList);
  useEffect(() => { load(); }, []);

  const handleShowQr = async (comp: Competition) => {
    setQrComp(comp);
    setQrDataUrl('');
    setQrLoading(true);
    try {
      const url = buildRegistrationUrl(comp.id);
      const dataUrl = await QRCode.toDataURL(url, {
        width: 520,
        margin: 2,
        errorCorrectionLevel: 'M',
        color: { dark: '#0f172a', light: '#ffffff' },
      });
      setQrDataUrl(dataUrl);
    } catch (err: any) {
      toast.error('二维码生成失败：' + (err?.message || '未知错误'));
    } finally {
      setQrLoading(false);
    }
  };

  const qrUrl = qrComp ? buildRegistrationUrl(qrComp.id) : '';

  const handleCopyQrUrl = async () => {
    try {
      await navigator.clipboard.writeText(qrUrl);
      toast.success('报名链接已复制');
    } catch {
      toast.error('复制失败，请手动复制下方链接');
    }
  };

  const handleDownloadQr = () => {
    if (!qrDataUrl || !qrComp) return;
    const a = document.createElement('a');
    a.href = qrDataUrl;
    const safeName = qrComp.name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 40);
    a.download = `报名二维码-${safeName}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleOpen = (comp?: Competition) => {
    if (comp) { setEditId(comp.id); setForm({ ...comp, registrationDeadline: toDatetimeLocalValue(comp.registrationDeadline) }); }
    else { setEditId(null); setForm({ ...emptyForm }); }
    setOpen(true);
  };

  // 赛事图片上传：复用 athlete-avatars 存储桶，走 competition-logo/ 公开路径
  const handleLogoUpload = async (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) { toast.error('请选择图片文件'); return; }
    setLogoUploading(true);
    try {
      const compressed = await compressImageFile(file, 640, 0.82);
      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
      // 已存在赛事用 compId 做文件名（覆盖旧图）；新建赛事用时间戳，保存时写入 logoUrl
      const nameKey = editId || `new-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const fileName = `competition-logo/${nameKey}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from('athlete-avatars')
        .upload(fileName, compressed, { upsert: true, contentType: compressed.type || 'image/jpeg' });
      if (upErr) throw upErr;
      const { data: urlData } = supabase.storage.from('athlete-avatars').getPublicUrl(fileName);
      setForm(prev => ({ ...prev, logoUrl: urlData.publicUrl }));
      toast.success('赛事图片已上传');
    } catch (err: any) {
      toast.error('图片上传失败：' + (err?.message || '未知错误'));
    } finally {
      setLogoUploading(false);
      if (logoInputRef.current) logoInputRef.current.value = '';
    }
  };

  // 竞赛规程 PDF：走 competition-pdf/ 公开只读路径，仅管理员会话可写
  const handlePdfUpload = async (file?: File) => {
    if (!file) return;
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    if (!isPdf) { toast.error('请选择 PDF 格式的竞赛规程'); return; }
    if (file.size > 20 * 1024 * 1024) { toast.error('PDF 文件不能超过 20MiB'); return; }
    setPdfUploading(true);
    try {
      const nameKey = editId || `new-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const fileName = `competition-pdf/${nameKey}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.pdf`;
      const { error: upErr } = await supabase.storage
        .from('athlete-avatars')
        .upload(fileName, file, { upsert: true, contentType: 'application/pdf' });
      if (upErr) throw upErr;
      const { data: urlData } = supabase.storage.from('athlete-avatars').getPublicUrl(fileName);
      setForm(prev => ({ ...prev, regulationPdfUrl: urlData.publicUrl }));
      toast.success('竞赛规程 PDF 已上传');
    } catch (err: any) {
      toast.error('PDF 上传失败：' + (err?.message || '未知错误'));
    } finally {
      setPdfUploading(false);
      if (pdfInputRef.current) pdfInputRef.current.value = '';
    }
  };

  const handleSave = async () => {
    if (!form.name || !form.venue || !form.startDate) return;
    try {
      if (editId) await competitionStore.update(editId, form);
      else await competitionStore.create(form);
      setOpen(false);
      load();
      toast.success(editId ? '赛事已更新' : '赛事已创建');
    } catch (err: any) {
      toast.error('保存失败：' + (err?.message || '未知错误'));
    }
  };

  const handleDelete = (id: string) => setDeleteId(id);
  const confirmDelete = async () => {
    if (!deleteId) return;
    try {
      await competitionStore.delete(deleteId);
      load();
      toast.success('赛事已删除');
    } catch (err: any) {
      toast.error('删除失败：' + (err?.message || '未知错误'));
    }
    setDeleteId(null);
  };

  const f = (k: keyof typeof form, v: string) => setForm(prev => ({ ...prev, [k]: v }));

  return (
    <div className="p-6">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h2 className="text-xl font-bold text-foreground">赛事管理</h2>
          <p className="text-muted-foreground text-sm mt-0.5">创建和管理跳绳赛事基本信息</p>
        </div>
        <Button onClick={() => handleOpen()} className="bg-primary hover:bg-primary text-primary-foreground gap-1.5">
          <Plus className="w-4 h-4" />创建赛事
        </Button>
      </div>

      {list.length === 0 ? (
        <div className="text-center py-20 text-muted-foreground">
          <Calendar className="w-12 h-12 mx-auto mb-3 opacity-30" />
          <p>暂无赛事，点击右上角创建第一个赛事</p>
        </div>
      ) : (
        <div className="space-y-3">
          {list.map(comp => {
            const st = statusMap[getCompetitionDisplayStatus(comp)];
            return (
              <Card key={comp.id} className="bg-card border-0 shadow-sm hover:shadow-md transition-shadow">
                <CardContent className="p-5">
                  <div className="flex items-start justify-between gap-4">
                    {comp.logoUrl && (
                      <img src={comp.logoUrl} alt="赛事图片" className="w-16 h-16 rounded-xl object-cover border border-border shrink-0" />
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-semibold text-foreground text-base">{comp.name}</h3>
                        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${st.color}`}>
                          {st.label}
                        </span>
                      </div>
                      {comp.subtitle && <p className="text-sm text-muted-foreground mt-0.5">{comp.subtitle}</p>}
                      <div className="flex flex-wrap gap-4 mt-3 text-sm text-muted-foreground">
                        <span className="flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-primary" />{comp.venue}
                        </span>
                        <span className="flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 text-primary" />
                          {comp.startDate} 至 {comp.endDate}
                        </span>
                        <span className="flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-amber-400" />
                          报名截止：{formatDeadlineValue(comp.registrationDeadline)}
                        </span>
                        {(comp.maxIndividualEvents || comp.maxTeamEvents) && (
                          <span className="flex items-center gap-1.5 text-purple-500">
                            限报：{comp.maxIndividualEvents ? `个人${comp.maxIndividualEvents}项` : ''}{comp.maxIndividualEvents && comp.maxTeamEvents ? ' / ' : ''}{comp.maxTeamEvents ? `集体${comp.maxTeamEvents}项` : ''}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Button variant="outline" size="sm" onClick={() => handleShowQr(comp)} className="gap-1.5 text-primary hover:text-primary hover:bg-primary/5 border-primary/25">
                        <QrCode className="w-3.5 h-3.5" />报名二维码
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => handleOpen(comp)} className="gap-1.5">
                        <Edit2 className="w-3.5 h-3.5" />编辑
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => handleDelete(comp.id)}
                        className="text-red-500 hover:text-dangerfg hover:bg-dangerbg border-dangerbg gap-1.5">
                        <Trash2 className="w-3.5 h-3.5" />删除
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* 赛事专属报名二维码 */}
      <Dialog open={!!qrComp} onOpenChange={(o) => !o && setQrComp(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>报名二维码 · {qrComp?.name}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col items-center gap-4 py-2">
            <p className="text-sm text-muted-foreground text-center">扫码后直接进入该赛事报名；俱乐部账号登录后自动选中，无需手动找赛事</p>
            <div className="p-3 bg-card border border-border rounded-xl min-h-[200px] flex items-center justify-center">
              {qrLoading ? (
                <span className="text-sm text-muted-foreground">生成中...</span>
              ) : qrDataUrl ? (
                <img src={qrDataUrl} alt="报名二维码" className="w-64 h-64" />
              ) : null}
            </div>
            <div className="w-full">
              <Label>专属报名链接</Label>
              <div className="flex gap-2 mt-1">
                <Input readOnly value={qrUrl} className="text-xs font-mono" onFocus={e => e.target.select()} />
                <Button variant="outline" size="sm" onClick={handleCopyQrUrl} className="shrink-0 gap-1.5">
                  <Copy className="w-3.5 h-3.5" />复制
                </Button>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setQrComp(null)}>关闭</Button>
            <Button onClick={handleDownloadQr} disabled={!qrDataUrl} className="bg-primary hover:bg-primary text-primary-foreground gap-1.5">
              <Download className="w-3.5 h-3.5" />下载二维码 PNG
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editId ? '编辑赛事' : '创建新赛事'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="grid grid-cols-1 gap-4">
              <div>
                <Label>赛事图片 / LOGO</Label>
                <div className="mt-1 flex items-center gap-3">
                  <div className="w-20 h-20 rounded-xl border border-border bg-muted flex items-center justify-center overflow-hidden shrink-0">
                    {form.logoUrl ? (
                      <img src={form.logoUrl} alt="赛事图片预览" className="w-full h-full object-cover" />
                    ) : (
                      <ImagePlus className="w-7 h-7 text-muted-foreground" />
                    )}
                  </div>
                  <div className="flex-1 space-y-2">
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                      className="hidden"
                      onChange={e => void handleLogoUpload(e.target.files?.[0])}
                    />
                    <Button type="button" variant="outline" size="sm" disabled={logoUploading}
                      onClick={() => logoInputRef.current?.click()} className="gap-1.5">
                      {logoUploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImagePlus className="w-3.5 h-3.5" />}
                      {logoUploading ? '上传中...' : (form.logoUrl ? '更换图片' : '上传图片')}
                    </Button>
                    {form.logoUrl && (
                      <Button type="button" variant="ghost" size="sm" onClick={() => f('logoUrl', '')} className="gap-1.5 text-muted-foreground">
                        <X className="w-3.5 h-3.5" />移除
                      </Button>
                    )}
                    <p className="text-xs text-muted-foreground">建议方形图片，上传后显示在小程序赛事列表卡片上</p>
                  </div>
                </div>
              </div>
              <div>
                <Label>赛事名称 <span className="text-red-500">*</span></Label>
                <Input className="mt-1" placeholder="如：2024年全国青少年跳绳锦标赛" value={form.name} onChange={e => f('name', e.target.value)} />
              </div>
              <div>
                <Label>副标题</Label>
                <Input className="mt-1" placeholder="主办单位等信息" value={form.subtitle || ''} onChange={e => f('subtitle', e.target.value)} />
              </div>
              <div>
                <Label>比赛场地 <span className="text-red-500">*</span></Label>
                <Input className="mt-1" placeholder="如：国家体育馆综合训练中心" value={form.venue} onChange={e => f('venue', e.target.value)} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>开始日期 <span className="text-red-500">*</span></Label>
                  <Input className="mt-1" type="date" value={form.startDate} onChange={e => f('startDate', e.target.value)} />
                </div>
                <div>
                  <Label>结束日期</Label>
                  <Input className="mt-1" type="date" value={form.endDate} onChange={e => f('endDate', e.target.value)} />
                </div>
              </div>
              <div>
                <Label>报名截止时间</Label>
                <Input className="mt-1" type="datetime-local" value={form.registrationDeadline} onChange={e => f('registrationDeadline', e.target.value)} />
              </div>
              <div>
                <Label>赛事状态</Label>
                <Select value={form.status} onValueChange={v => f('status', v)}>
                  <SelectTrigger className="mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="draft">草稿</SelectItem>
                    <SelectItem value="open">报名中</SelectItem>
                    <SelectItem value="closed">已截止</SelectItem>
                    <SelectItem value="completed">已结束</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>赛事介绍</Label>
                <Textarea className="mt-1" rows={4} placeholder="赛事简介、参赛须知等，将展示在小程序赛事详情页；留空则不显示" value={form.description || ''} onChange={e => f('description', e.target.value)} />
              </div>
              <div>
                <Label>竞赛规程 PDF</Label>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <input
                    ref={pdfInputRef}
                    type="file"
                    accept="application/pdf,.pdf"
                    className="hidden"
                    onChange={e => void handlePdfUpload(e.target.files?.[0])}
                  />
                  <Button type="button" variant="outline" size="sm" disabled={pdfUploading}
                    onClick={() => pdfInputRef.current?.click()} className="gap-1.5">
                    {pdfUploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                    {pdfUploading ? '上传中...' : (form.regulationPdfUrl ? '更换规程 PDF' : '上传规程 PDF')}
                  </Button>
                  {form.regulationPdfUrl && (
                    <>
                      <a href={form.regulationPdfUrl} target="_blank" rel="noreferrer"
                        className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline">
                        <FileText className="w-3.5 h-3.5" />查看规程
                      </a>
                      <Button type="button" variant="ghost" size="sm" onClick={() => f('regulationPdfUrl', '')}
                        className="gap-1 text-muted-foreground">
                        <X className="w-3.5 h-3.5" />移除
                      </Button>
                    </>
                  )}
                </div>
                <p className="text-xs text-muted-foreground mt-1">仅支持 PDF，最大 20MiB；上传后小程序赛事详情页可在线查看，留空则不显示</p>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>取消</Button>
            <Button onClick={handleSave} className="bg-primary hover:bg-primary text-primary-foreground">
              {editId ? '保存修改' : '创建赛事'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 删除赛事确认 */}
      <AlertDialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除赛事？</AlertDialogTitle>
            <AlertDialogDescription>
              删除后所有关联的报名数据仍需手动清理，此操作不可撤回。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-red-600 hover:bg-red-700">
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
