import { useEffect, useRef, useState } from 'react';
import { QrCode, Upload, ImageIcon, ExternalLink, Save, Eye, EyeOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { CenterAlert } from '@/components/CenterAlert';
import { supabase } from '@/lib/supabase';
import {
  WECHAT_GROUP_TITLE, WECHAT_QR_KEY,
  getWechatGroupTitle, isWechatGroupVisible,
  saveWechatGroupTitle, saveWechatGroupVisible,
  wechatQrUrl,
} from '@/lib/wechatGroup';

const MAX_QR_BYTES = 10 * 1024 * 1024;

export default function AdminWechatGroup() {
  const [src, setSrc] = useState(() => wechatQrUrl());
  const [uploading, setUploading] = useState(false);
  const [alertMsg, setAlertMsg] = useState<string | null>(null);
  const [alertVariant, setAlertVariant] = useState<'error' | 'success'>('error');
  const [title, setTitle] = useState(WECHAT_GROUP_TITLE);
  const [savingTitle, setSavingTitle] = useState(false);
  const [visible, setVisible] = useState(true);
  const [savingVisible, setSavingVisible] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  /** 统一弹窗提示：成功用对勾，失败用叉号 */
  const notify = (message: string, variant: 'error' | 'success' = 'error') => {
    setAlertMsg(message);
    setAlertVariant(variant);
  };

  useEffect(() => {
    getWechatGroupTitle().then(setTitle).catch(() => {});
    isWechatGroupVisible().then(setVisible).catch(() => {});
  }, []);

  const handleToggleVisible = async (next: boolean) => {
    const previous = visible;
    setVisible(next);            // 立即反馈
    setSavingVisible(true);
    try {
      await saveWechatGroupVisible(next);
      notify(next
        ? '已开启展示，俱乐部端刷新后即可看到微信群公告'
        : '已关闭展示，俱乐部端不再显示微信群公告，报名成功后也不再弹窗提醒', 'success');
    } catch (err: any) {
      setVisible(previous);      // 保存失败回滚
      notify('保存失败：' + (err?.message || '请重试'));
    } finally {
      setSavingVisible(false);
    }
  };

  const handleSaveTitle = async () => {
    if (!title.trim()) {
      notify('群名称不能为空');
      return;
    }
    setSavingTitle(true);
    try {
      await saveWechatGroupTitle(title);
      notify('群名称已更新，俱乐部端刷新后即可看到', 'success');
    } catch (err: any) {
      notify('保存失败：' + (err?.message || '请重试'));
    } finally {
      setSavingTitle(false);
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png'].includes(file.type)) {
      notify('微信群二维码仅支持 JPG 或 PNG 格式');
      e.target.value = '';
      return;
    }
    if (file.size > MAX_QR_BYTES) {
      notify('微信群二维码图片不能超过 10MB');
      e.target.value = '';
      return;
    }

    setUploading(true);
    try {
      const { error } = await supabase.storage
        .from('athlete-avatars')
        .upload(WECHAT_QR_KEY, file, { upsert: true, contentType: file.type });
      if (error) throw error;
      setSrc(wechatQrUrl());
      notify('微信群二维码已更新', 'success');
    } catch (err: any) {
      notify('上传失败：' + (err?.message || '请重试'));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className="p-4 sm:p-6 max-w-3xl">
      <div className="mb-4 sm:mb-6">
        <h2 className="text-lg sm:text-xl font-bold text-foreground">微信群公告</h2>
        <p className="text-muted-foreground text-xs sm:text-sm mt-0.5">上传后，俱乐部端首页和报名成功弹窗会立即显示新二维码</p>
      </div>

      {/* 展示开关 */}
      <Card className="border-0 shadow-sm mb-4 sm:mb-5">
        <CardContent className="p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${visible ? 'bg-successbg text-successfg' : 'bg-muted text-muted-foreground'}`}>
              {visible ? <Eye className="w-5 h-5" /> : <EyeOff className="w-5 h-5" />}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-foreground">展示微信群公告</div>
                  <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                    {visible
                      ? '开启中：俱乐部端首页显示二维码公告卡片，报名提交成功后弹窗提醒加入微信群。'
                      : '已关闭：俱乐部端首页不显示公告卡片，报名成功后也不再弹窗提醒。'}
                  </p>
                </div>
                <Switch
                  checked={visible}
                  onCheckedChange={handleToggleVisible}
                  disabled={savingVisible}
                  aria-label="展示微信群公告开关"
                  className="shrink-0 mt-0.5"
                />
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="border-0 shadow-sm">
        <CardHeader>
          <CardTitle className="text-sm flex items-center gap-2">
            <QrCode className="w-4 h-4 text-successfg" />
            当前微信群二维码
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-4">
            <div className="w-48 h-48 shrink-0 rounded-xl border border-border bg-card p-2 flex items-center justify-center">
              <img src={src} alt="微信群二维码" className="w-full h-full object-contain" />
            </div>
            <div className="min-w-0 flex-1 space-y-2">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-muted-foreground" htmlFor="wechat-group-title">群名称（可直接修改）</label>
                <div className="flex gap-2">
                  <input
                    id="wechat-group-title"
                    type="text"
                    value={title}
                    maxLength={100}
                    onChange={e => setTitle(e.target.value)}
                    className="flex-1 min-w-0 h-9 rounded-lg border border-border bg-card px-3 text-sm text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500"
                  />
                  <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5 h-9" onClick={handleSaveTitle} disabled={savingTitle || !title.trim()}>
                    <Save className="w-3.5 h-3.5" />
                    {savingTitle ? '保存中...' : '保存'}
                  </Button>
                </div>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                俱乐部负责人登录后，在团队管理和在线报名页顶部可见；报名提交成功后会弹窗提醒加入。
              </p>
              <p className="text-xs text-warningfg bg-warningbg border border-warningbg rounded-lg px-3 py-2">
                群二维码通常有有效期（你上传的图片里标注为 12 月 4 日前）。到期后请在这里重新上传新二维码，无需改代码重新部署。
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5" onClick={() => fileRef.current?.click()} disabled={uploading}>
                  <Upload className="w-3.5 h-3.5" />
                  {uploading ? '上传中...' : '替换二维码'}
                </Button>
                <a href={src} target="_blank" rel="noopener noreferrer">
                  <Button size="sm" variant="outline" className="h-9 gap-1.5">
                    <ExternalLink className="w-3.5 h-3.5" />查看大图
                  </Button>
                </a>
              </div>
              <input ref={fileRef} type="file" accept="image/jpeg,image/png" className="hidden" onChange={handleUpload} />
              <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                <ImageIcon className="w-3 h-3" />建议上传清晰的二维码原图，JPG/PNG，不超过 10MB
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <CenterAlert open={!!alertMsg} title="提示" message={alertMsg || ''} variant={alertVariant} onClose={() => setAlertMsg(null)} />
    </div>
  );
}
