import { useState, useEffect, useRef } from 'react';
import QRCode from 'qrcode';
import { Trophy, Calendar, MapPin, ChevronRight, LogOut, Plus, Pencil, Save, Trash2, X, QrCode, Download, Copy, ImagePlus, Loader2, FileText, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { competitionStore, adminAuth } from '@/lib/store';
import { supabase } from '@/lib/supabase';
import { compressImageFile } from '@/lib/imageCompress';
import { buildRegistrationUrl } from '@/lib/registrationLink';
import { toDatetimeLocalValue, getCompetitionDisplayStatus } from '@/lib/deadline';
import { toast } from 'sonner';
import type { Competition } from '@/types';
import BrandLogo from '@/components/BrandLogo';

interface Props {
  onSelect: (comp: Competition) => void;
  onLogout: () => void;
}

const statusMap: Record<string, { label: string; cls: string }> = {
  draft: { label: '草稿', cls: 'bg-muted text-muted-foreground' },
  open: { label: '报名中', cls: 'bg-successbg text-successfg' },
  closed: { label: '已截止', cls: 'bg-warningbg text-warningfg' },
  completed: { label: '已结束', cls: 'bg-primary/10 text-primary' },
};

const emptyForm = {
  name: '', subtitle: '', venue: '', startDate: '', endDate: '',
  registrationDeadline: '', selfEditDeadline: '', status: 'draft' as Competition['status'], description: '', logoUrl: '', regulationPdfUrl: '',
};

export default function CompetitionSelector({ onSelect, onLogout }: Props) {
  const [comps, setComps] = useState<Competition[]>([]);
  const [loading, setLoading] = useState(true);

  // 创建 / 编辑 共用弹窗
  const [showModal, setShowModal] = useState(false);
  const [editingComp, setEditingComp] = useState<Competition | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [logoUploading, setLogoUploading] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const [pdfUploading, setPdfUploading] = useState(false);
  const pdfInputRef = useRef<HTMLInputElement>(null);

  // 删除确认
  const [deletingComp, setDeletingComp] = useState<Competition | null>(null);
  const [deleting, setDeleting] = useState(false);

  // 赛事专属报名二维码
  const [qrComp, setQrComp] = useState<Competition | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrLoading, setQrLoading] = useState(false);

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

  const loadComps = () => {
    competitionStore.getAll().then(c => {
      setComps(c);
      setLoading(false);
    });
  };

  useEffect(loadComps, []);

  const openCreate = () => {
    setEditingComp(null);
    setForm(emptyForm);
    setShowModal(true);
  };

  const openEdit = (comp: Competition) => {
    setEditingComp(comp);
    setForm({
      name: comp.name || '',
      subtitle: comp.subtitle || '',
      venue: comp.venue || '',
      startDate: comp.startDate || '',
      endDate: comp.endDate || '',
      registrationDeadline: toDatetimeLocalValue(comp.registrationDeadline),
      selfEditDeadline: comp.selfEditDeadline ? toDatetimeLocalValue(comp.selfEditDeadline) : '',
      status: comp.status || 'draft',
      description: comp.description || '',
      logoUrl: comp.logoUrl || '',
      regulationPdfUrl: comp.regulationPdfUrl || '',
    });
    setShowModal(true);
  };

  // 赛事图片 / LOGO：复用 athlete-avatars 桶的 competition-logo/ 公开路径
  const handleLogoUpload = async (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('请选择图片文件');
      return;
    }
    setLogoUploading(true);
    try {
      const compressed = await compressImageFile(file, 640, 0.82);
      const mime = compressed.type || file.type || 'image/jpeg';
      const extMap: Record<string, string> = {
        'image/png': 'png',
        'image/webp': 'webp',
        'image/gif': 'gif',
        'image/avif': 'avif',
      };
      const ext = extMap[mime] || 'jpg';
      const nameKey = editingComp?.id || `new-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const fileName = `competition-logo/${nameKey}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from('athlete-avatars')
        .upload(fileName, compressed, { upsert: true, contentType: mime });
      if (upErr) throw upErr;
      const { data: urlData } = supabase.storage.from('athlete-avatars').getPublicUrl(fileName);
      setForm(prev => ({ ...prev, logoUrl: urlData.publicUrl }));
      toast.success('赛事图片已上传，点击保存修改后生效');
    } catch (err: any) {
      toast.error('图片上传失败：' + (err?.message || '未知错误'));
    } finally {
      setLogoUploading(false);
      if (logoInputRef.current) logoInputRef.current.value = '';
    }
  };

  // 竞赛规程 PDF：管理员专属上传，走 competition-pdf/ 公开只读路径
  const handlePdfUpload = async (file?: File) => {
    if (!file) return;
    if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) {
      toast.error('请选择 PDF 格式的竞赛规程');
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      toast.error('PDF 文件不能超过 20MiB');
      return;
    }
    setPdfUploading(true);
    try {
      const nameKey = editingComp?.id || `new-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const fileName = `competition-pdf/${nameKey}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.pdf`;
      const { error: upErr } = await supabase.storage
        .from('athlete-avatars')
        .upload(fileName, file, { upsert: true, contentType: 'application/pdf' });
      if (upErr) throw upErr;
      const { data: urlData } = supabase.storage.from('athlete-avatars').getPublicUrl(fileName);
      setForm(prev => ({ ...prev, regulationPdfUrl: urlData.publicUrl }));
      toast.success('竞赛规程 PDF 已上传，点击保存修改后生效');
    } catch (err: any) {
      toast.error('PDF 上传失败：' + (err?.message || '未知错误'));
    } finally {
      setPdfUploading(false);
      if (pdfInputRef.current) pdfInputRef.current.value = '';
    }
  };

  const handleDelete = async () => {
    if (!deletingComp) return;
    setDeleting(true);
    try {
      await competitionStore.delete(deletingComp.id);
      toast.success('赛事已删除');
      setDeletingComp(null);
      loadComps();
    } catch {
      toast.error('删除失败，请重试');
    } finally {
      setDeleting(false);
    }
  };

  const handleSave = async () => {
    if (!form.name.trim() || !form.venue.trim() || !form.startDate || !form.endDate) {
      toast.error('请填写赛事名称、场地和日期');
      return;
    }
    setSaving(true);
    try {
      const payload: any = {
        name: form.name.trim(),
        subtitle: form.subtitle.trim() || undefined,
        venue: form.venue.trim(),
        startDate: form.startDate,
        endDate: form.endDate,
        registrationDeadline: form.registrationDeadline || form.endDate,
        selfEditDeadline: form.selfEditDeadline || null,
        status: form.status,
        description: form.description.trim() || '',
        logoUrl: form.logoUrl || null,
        regulationPdfUrl: form.regulationPdfUrl || '',
      };

      if (editingComp) {
        await competitionStore.update(editingComp.id, payload);
        toast.success('赛事已更新');
      } else {
        const created = await competitionStore.create(payload);
        toast.success('赛事创建成功');
        setShowModal(false);
        onSelect(created);
        return;
      }
      setShowModal(false);
      loadComps();
    } catch {
      toast.error(editingComp ? '更新失败，请重试' : '创建失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  const currentAdmin = adminAuth.getCurrentUser();
  const hasComps = comps.length > 0;

  return (
    <div className="admin-entry-page min-h-screen bg-muted flex flex-col">
      {/* Header */}
      <header className="h-14 bg-card border-b border-border flex items-center px-4 sm:px-6 gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <BrandLogo size={32} radius={10} className="shrink-0" />
          <div>
            <div className="font-semibold text-foreground text-sm">选择赛事</div>
            <div className="text-xs text-muted-foreground">Select Competition</div>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {currentAdmin && (
            <span className="text-xs text-muted-foreground bg-muted px-2 py-1 rounded">{currentAdmin.displayName}</span>
          )}
          <Button variant="ghost" size="sm" onClick={onLogout} className="text-muted-foreground hover:text-red-500 gap-1">
            <LogOut className="w-3.5 h-3.5" />退出
          </Button>
        </div>
      </header>

      {/* Content */}
      <main className="flex-1 flex items-start justify-center px-4 py-12">
        <div className="w-full max-w-2xl">
          {/* Title */}
          <div className="text-center mb-8">
            <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-primary mb-4">
              <Trophy className="w-8 h-8 text-white" />
            </div>
            <h1 className="text-2xl font-bold text-foreground mb-1">选择要管理的赛事</h1>
            <p className="text-muted-foreground text-sm">
              {loading ? '加载中...' :
               hasComps ? '选择一个赛事进入管理后台，不同赛事数据完全隔离' :
               '还没有创建任何赛事'}
            </p>
            <div className="mt-4">
              <Button onClick={openCreate} className="gap-1.5">
                <Plus className="w-4 h-4" />新建赛事
              </Button>
            </div>
          </div>

          {loading ? (
            <div className="text-center py-16">
              <div className="text-muted-foreground">加载赛事列表...</div>
            </div>
          ) : !hasComps ? (
            /* 空状态 */
            <div className="text-center py-16 bg-card rounded-xl border border-dashed border-border">
              <Calendar className="w-12 h-12 mx-auto mb-3 text-muted-foreground" />
              <p className="text-muted-foreground mb-2">还没有创建任何赛事</p>
              <p className="text-muted-foreground text-sm">
                点击上方「新建赛事」按钮创建第一个赛事，各赛事数据完全隔离
              </p>
            </div>
          ) : (
            /* 赛事列表 */
            <div className="space-y-3">
              {comps.map(comp => {
                const displayStatus = getCompetitionDisplayStatus(comp);
                const st = statusMap[displayStatus] || statusMap.draft;
                return (
                  <div
                    key={comp.id}
                    className="bg-card rounded-xl border border-border hover:border-primary hover:shadow-md hover:shadow-primary/10 transition-all group flex items-center gap-4"
                  >
                    <button
                      onClick={() => onSelect(comp)}
                      className="flex-1 flex items-center gap-4 p-5 text-left cursor-pointer"
                    >
                      <div className="w-10 h-10 rounded-xl bg-primary/5 flex items-center justify-center shrink-0 overflow-hidden group-hover:bg-primary/10 transition-colors">
                        {comp.logoUrl ? (
                          <img src={comp.logoUrl} alt="赛事图片" className="w-full h-full object-cover" />
                        ) : (
                          <Trophy className="w-5 h-5 text-primary" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-semibold text-foreground group-hover:text-primary transition-colors">{comp.name}</h3>
                          <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${st.cls}`}>{st.label}</span>
                        </div>
                        {comp.subtitle && (
                          <p className="text-sm text-muted-foreground mt-0.5 truncate">{comp.subtitle}</p>
                        )}
                        <div className="flex flex-wrap gap-3 mt-2 text-xs text-muted-foreground">
                          <span className="flex items-center gap-1"><MapPin className="w-3 h-3" />{comp.venue}</span>
                          <span className="flex items-center gap-1"><Calendar className="w-3 h-3" />{comp.startDate} ~ {comp.endDate}</span>
                        </div>
                      </div>
                      <ChevronRight className="w-5 h-5 text-muted-foreground group-hover:text-primary group-hover:translate-x-1 transition-all shrink-0" />
                    </button>
                    {/* 操作按钮 */}
                    <div className="pr-3 flex items-center gap-1">
                      <button
                        onClick={(e) => { e.stopPropagation(); handleShowQr(comp); }}
                        className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-primary/5 text-muted-foreground hover:text-primary transition-colors"
                        title="报名二维码"
                      >
                        <QrCode className="w-4 h-4" />
                      </button>
                      <button
                        onClick={(e) => { e.stopPropagation(); openEdit(comp); }}
                        className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-primary/5 text-muted-foreground hover:text-primary transition-colors"
                        title="编辑赛事"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        onClick={(e) => { e.stopPropagation(); setDeletingComp(comp); }}
                        className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-dangerbg text-muted-foreground hover:text-red-500 transition-colors"
                        title="删除赛事"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {/* Footer */}
      <footer className="text-center py-4 text-xs text-muted-foreground">
        星跃跳绳赛事报名系统 · 赛事管理后台
      </footer>

      {/* 创建/编辑赛事弹窗（共用） */}
      <Dialog open={showModal} onOpenChange={setShowModal}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingComp ? '编辑赛事' : '创建新赛事'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">赛事图片 / LOGO</label>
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
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={logoUploading}
                    onClick={() => logoInputRef.current?.click()}
                    className="gap-1.5"
                  >
                    {logoUploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImagePlus className="w-3.5 h-3.5" />}
                    {logoUploading ? '上传中...' : (form.logoUrl ? '更换图片' : '上传图片')}
                  </Button>
                  {form.logoUrl && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setForm(prev => ({ ...prev, logoUrl: '' }))}
                      className="gap-1.5 text-muted-foreground"
                    >
                      <X className="w-3.5 h-3.5" />移除
                    </Button>
                  )}
                  <p className="text-xs text-muted-foreground">建议方形图片；上传后点击「保存修改」生效，小程序赛事列表会显示该图片</p>
                </div>
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">赛事名称 <span className="text-red-400">*</span></label>
              <input
                type="text"
                value={form.name}
                onChange={e => setForm(p => ({ ...p, name: e.target.value }))}
                placeholder="如：2024年全国青少年跳绳锦标赛"
                className="w-full px-3 py-2 rounded-lg border border-border bg-card text-sm focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-all"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">副标题</label>
              <input
                type="text"
                value={form.subtitle}
                onChange={e => setForm(p => ({ ...p, subtitle: e.target.value }))}
                placeholder="主办单位等信息"
                className="w-full px-3 py-2 rounded-lg border border-border bg-card text-sm focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-all"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">比赛场地 <span className="text-red-400">*</span></label>
              <input
                type="text"
                value={form.venue}
                onChange={e => setForm(p => ({ ...p, venue: e.target.value }))}
                placeholder="如：国家体育馆综合训练中心"
                className="w-full px-3 py-2 rounded-lg border border-border bg-card text-sm focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-all"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-foreground mb-1">开始日期 <span className="text-red-400">*</span></label>
                <input
                  type="date"
                  value={form.startDate}
                  onChange={e => setForm(p => ({ ...p, startDate: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-border bg-card text-sm focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-all"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-foreground mb-1">结束日期 <span className="text-red-400">*</span></label>
                <input
                  type="date"
                  value={form.endDate}
                  onChange={e => setForm(p => ({ ...p, endDate: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-border bg-card text-sm focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-all"
                />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">报名截止时间</label>
              <input
                type="datetime-local"
                value={form.registrationDeadline}
                onChange={e => setForm(p => ({ ...p, registrationDeadline: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-border bg-card text-sm focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-all"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">
                自助修改截止时间
                <span className="ml-2 text-xs font-normal text-muted-foreground">留空=不允许自助改，仍需管理员解锁</span>
              </label>
              <input
                type="datetime-local"
                value={form.selfEditDeadline}
                onChange={e => setForm(p => ({ ...p, selfEditDeadline: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-border bg-card text-sm focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-all"
              />
              <p className="mt-1 text-xs text-muted-foreground">此前报名单位可自行取消报名、增删或更改项目，无需找管理员解锁；到期自动锁定。</p>
            </div>
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">赛事状态</label>
              <Select value={form.status} onValueChange={v => setForm(p => ({ ...p, status: v as Competition['status'] }))}>
                <SelectTrigger className="w-full">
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
              <label className="block text-sm font-medium text-foreground mb-1">赛事介绍</label>
              <Textarea
                rows={4}
                value={form.description}
                onChange={e => setForm(p => ({ ...p, description: e.target.value }))}
                placeholder="赛事简介、参赛须知等，将展示在小程序赛事详情页；留空则不显示"
                className="resize-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">竞赛规程 PDF</label>
              <div className="flex flex-wrap items-center gap-2">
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
                    <Button type="button" variant="ghost" size="sm"
                      onClick={() => setForm(p => ({ ...p, regulationPdfUrl: '' }))}
                      className="gap-1 text-muted-foreground">
                      <X className="w-3.5 h-3.5" />移除
                    </Button>
                  </>
                )}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">仅支持 PDF，最大 20MiB；上传后小程序赛事详情页可在线查看，留空则不显示</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowModal(false)}>取消</Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? '保存中...' : editingComp ? <><Save className="w-4 h-4" />保存修改</> : <><Plus className="w-4 h-4" />创建赛事</>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 赛事专属报名二维码弹窗 */}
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
              <label className="block text-sm font-medium text-foreground mb-1">专属报名链接</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  readOnly
                  value={qrUrl}
                  onFocus={e => e.target.select()}
                  className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-border bg-card text-xs font-mono outline-none focus:border-primary"
                />
                <Button variant="outline" size="sm" onClick={handleCopyQrUrl} className="shrink-0 gap-1.5">
                  <Copy className="w-3.5 h-3.5" />复制
                </Button>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setQrComp(null)}>关闭</Button>
            <Button onClick={handleDownloadQr} disabled={!qrDataUrl} className="gap-1.5">
              <Download className="w-3.5 h-3.5" />下载二维码 PNG
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 删除确认弹窗 */}
      <AlertDialog open={!!deletingComp} onOpenChange={() => setDeletingComp(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除赛事？</AlertDialogTitle>
            <AlertDialogDescription>
              此操作不可撤销，将删除赛事及其所有相关数据
            </AlertDialogDescription>
          </AlertDialogHeader>
          <p className="text-sm text-foreground bg-muted rounded-lg px-3 py-2">
            赛事名称：<strong>{deletingComp?.name}</strong>
          </p>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              disabled={deleting}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              {deleting ? '删除中...' : '确认删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
