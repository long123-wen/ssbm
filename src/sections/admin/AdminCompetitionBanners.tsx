import { useState, useEffect, useRef } from 'react';
import { ImagePlus, Trash2, GripVertical, Eye, EyeOff, Loader2, Images } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { toast } from 'sonner';
import { competitionBannerStore } from '@/lib/store';
import { supabase } from '@/lib/supabase';
import { compressImageFile } from '@/lib/imageCompress';
import type { Competition, CompetitionBanner } from '@/types';

/**
 * 赛事轮播图管理（管理端独立板块）。
 * 一个赛事可配置多张轮播图：上传图片、填标题/副标题、调排序、启用停用、删除。
 * 小程序首页优先播放这里配置的自定义图；一个都没配时回退展示赛事信息卡。
 */
export default function AdminCompetitionBanners({ comp }: { comp: Competition }) {
  const [list, setList] = useState<CompetitionBanner[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [editing, setEditing] = useState<CompetitionBanner | null>(null);
  const [form, setForm] = useState({ imageUrl: '', title: '', subtitle: '', sortOrder: 0, isEnabled: true });
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    setLoading(true);
    try {
      setList(await competitionBannerStore.listByCompetition(comp.id));
    } catch (err: any) {
      toast.error('轮播图加载失败：' + (err?.message || '未知错误'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [comp.id]);

  const handleUpload = async (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) { toast.error('请选择图片文件'); return; }
    setUploading(true);
    try {
      // 轮播图为宽幅封面，压缩到 1200px 宽、质量 0.82
      const compressed = await compressImageFile(file, 1200, 0.82);
      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
      const fileName = `competition-banner/${comp.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from('athlete-avatars')
        .upload(fileName, compressed, { upsert: true, contentType: compressed.type || 'image/jpeg' });
      if (upErr) throw upErr;
      const { data: urlData } = supabase.storage.from('athlete-avatars').getPublicUrl(fileName);
      setForm(prev => ({ ...prev, imageUrl: urlData.publicUrl }));
      toast.success('图片已上传');
    } catch (err: any) {
      toast.error('图片上传失败：' + (err?.message || '未知错误'));
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const handleCreate = async () => {
    if (!form.imageUrl) { toast.error('请先上传图片'); return; }
    try {
      await competitionBannerStore.create({
        competitionId: comp.id,
        imageUrl: form.imageUrl,
        title: form.title,
        subtitle: form.subtitle,
        sortOrder: form.sortOrder,
        isEnabled: form.isEnabled,
      });
      setOpen(false);
      setForm({ imageUrl: '', title: '', subtitle: '', sortOrder: list.length, isEnabled: true });
      load();
      toast.success('轮播图已添加');
    } catch (err: any) {
      toast.error('添加失败：' + (err?.message || '未知错误'));
    }
  };

  const handleUpdate = async (b: CompetitionBanner, patch: Partial<CompetitionBanner>) => {
    try {
      await competitionBannerStore.update(b.id, {
        imageUrl: patch.imageUrl ?? undefined,
        title: patch.title ?? undefined,
        subtitle: patch.subtitle ?? undefined,
        sortOrder: patch.sortOrder ?? undefined,
        isEnabled: patch.isEnabled ?? undefined,
      });
      load();
    } catch (err: any) {
      toast.error('更新失败：' + (err?.message || '未知错误'));
    }
  };

  const handleDelete = async (b: CompetitionBanner) => {
    try {
      await competitionBannerStore.delete(b.id);
      load();
      toast.success('轮播图已删除');
    } catch (err: any) {
      toast.error('删除失败：' + (err?.message || '未知错误'));
    }
  };

  const move = async (b: CompetitionBanner, dir: -1 | 1) => {
    const idx = list.findIndex(x => x.id === b.id);
    const target = idx + dir;
    if (target < 0 || target >= list.length) return;
    const a = list[idx];
    const c = list[target];
    try {
      await competitionBannerStore.update(a.id, { sortOrder: c.sortOrder });
      await competitionBannerStore.update(c.id, { sortOrder: a.sortOrder });
      load();
    } catch (err: any) {
      toast.error('排序失败：' + (err?.message || '未知错误'));
    }
  };

  const openEdit = (b: CompetitionBanner) => {
    setEditing(b);
    setForm({ imageUrl: b.imageUrl, title: b.title, subtitle: b.subtitle, sortOrder: b.sortOrder, isEnabled: b.isEnabled });
    setOpen(true);
  };

  const openCreate = () => {
    setEditing(null);
    setForm({ imageUrl: '', title: '', subtitle: '', sortOrder: list.length, isEnabled: true });
    setOpen(true);
  };

  const submit = async () => {
    if (!form.imageUrl) { toast.error('请先上传图片'); return; }
    if (editing) {
      await handleUpdate(editing, form);
      setOpen(false);
      toast.success('轮播图已更新');
    } else {
      await handleCreate();
    }
  };

  return (
    <Card className="bg-card border-0 shadow-sm mt-4">
      <CardContent className="p-5">
        <div className="flex items-start justify-between gap-4 mb-4">
          <div className="flex items-start gap-3">
            <span className="w-9 h-9 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <Images className="w-4.5 h-4.5" />
            </span>
            <div>
              <h3 className="font-semibold text-foreground text-base">首页轮播图</h3>
              <p className="text-sm text-muted-foreground mt-0.5">
                配置后小程序首页顶部轮播播放这些自定义图片；一个都不配置时自动回退显示赛事信息卡。
              </p>
            </div>
          </div>
          <Button onClick={openCreate} className="bg-primary hover:bg-primary text-primary-foreground gap-1.5 shrink-0">
            <ImagePlus className="w-4 h-4" />添加轮播图
          </Button>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-muted-foreground text-sm">
            <Loader2 className="w-4 h-4 animate-spin" />加载中...
          </div>
        ) : list.length === 0 ? (
          <div className="text-center py-10 text-muted-foreground">
            <Images className="w-10 h-10 mx-auto mb-2.5 opacity-30" />
            <p className="text-sm">还没有配置轮播图，首页将展示赛事信息卡</p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {list.map((b, i) => (
              <div key={b.id} className="flex items-center gap-3 p-3 rounded-xl border border-border bg-background">
                <GripVertical className="w-4 h-4 text-muted-foreground/50 shrink-0" />
                <div className="w-24 h-14 rounded-lg overflow-hidden bg-muted shrink-0 border border-border">
                  {b.imageUrl && <img src={b.imageUrl} alt="轮播图" className="w-full h-full object-cover" />}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-medium text-foreground truncate">{b.title || '（未设置标题）'}</span>
                    {b.isEnabled
                      ? <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 text-successfg border-successbg">启用中</Badge>
                      : <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 text-muted-foreground">已停用</Badge>}
                  </div>
                  {b.subtitle && <p className="text-xs text-muted-foreground mt-0.5 truncate">{b.subtitle}</p>}
                  <p className="text-[11px] text-muted-foreground/70 mt-0.5">排序 {b.sortOrder}</p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <Button variant="ghost" size="sm" onClick={() => move(b, -1)} disabled={i === 0} className="h-8 w-8 p-0" title="上移">↑</Button>
                  <Button variant="ghost" size="sm" onClick={() => move(b, 1)} disabled={i === list.length - 1} className="h-8 w-8 p-0" title="下移">↓</Button>
                  <Button variant="ghost" size="sm" onClick={() => handleUpdate(b, { isEnabled: !b.isEnabled })}
                    className="h-8 w-8 p-0" title={b.isEnabled ? '停用' : '启用'}>
                    {b.isEnabled ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => openEdit(b)} className="h-8 px-2 text-xs">编辑</Button>
                  <Button variant="ghost" size="sm" onClick={() => handleDelete(b)}
                    className="h-8 w-8 p-0 text-red-500 hover:text-red-600" title="删除">
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>

      <Dialog open={open} onOpenChange={(o) => !o && setOpen(false)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? '编辑轮播图' : '添加轮播图'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-1">
            <div>
              <Label>轮播图片</Label>
              <div className="mt-1.5 rounded-xl border border-border overflow-hidden bg-muted/40">
                {form.imageUrl ? (
                  <img src={form.imageUrl} alt="预览" className="w-full h-40 object-cover" />
                ) : (
                  <div className="h-40 flex items-center justify-center text-muted-foreground text-sm">
                    {uploading ? '上传中...' : '尚未选择图片'}
                  </div>
                )}
              </div>
              <input ref={inputRef} type="file" accept="image/*" className="hidden" onChange={e => handleUpload(e.target.files?.[0])} />
              <Button variant="outline" size="sm" onClick={() => inputRef.current?.click()} disabled={uploading} className="mt-2 gap-1.5">
                {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImagePlus className="w-3.5 h-3.5" />}
                {form.imageUrl ? '更换图片' : '上传图片'}
              </Button>
              <p className="text-xs text-muted-foreground mt-1.5">建议尺寸 1200×600 以上横图，将自动压缩</p>
            </div>

            <div>
              <Label>标题（选填）</Label>
              <Input value={form.title} onChange={e => setForm(p => ({ ...p, title: e.target.value }))}
                placeholder="如：德州市首届全民跳绳大赛" className="mt-1.5" />
            </div>

            <div>
              <Label>副标题（选填）</Label>
              <Input value={form.subtitle} onChange={e => setForm(p => ({ ...p, subtitle: e.target.value }))}
                placeholder="如：星跃杯 · 2026 冬季赛" className="mt-1.5" />
            </div>

            <div className="flex gap-3">
              <div className="flex-1">
                <Label>排序</Label>
                <Input type="number" value={form.sortOrder} onChange={e => setForm(p => ({ ...p, sortOrder: Number(e.target.value) || 0 }))}
                  className="mt-1.5" />
                <p className="text-xs text-muted-foreground mt-1">数值越小越靠前</p>
              </div>
              <div className="flex-1">
                <Label>状态</Label>
                <label className="mt-2 flex items-center gap-2 text-sm text-foreground cursor-pointer">
                  <input type="checkbox" checked={form.isEnabled}
                    onChange={e => setForm(p => ({ ...p, isEnabled: e.target.checked }))}
                    className="w-4 h-4 accent-[hsl(var(--primary))]" />
                  启用（参与首页轮播）
                </label>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>取消</Button>
            <Button onClick={submit} className="bg-primary hover:bg-primary text-primary-foreground">
              {editing ? '保存修改' : '添加'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
