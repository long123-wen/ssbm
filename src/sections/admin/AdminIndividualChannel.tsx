import { useEffect, useState } from 'react';
import { UserRound, Search, ShieldCheck } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { CenterAlert } from '@/components/CenterAlert';
import { getIndividualChannelEnabled, setIndividualChannelEnabled } from '@/lib/individualRegistration';

export default function AdminIndividualChannel() {
  const [enabled, setEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [alert, setAlert] = useState<{ open: boolean; message: string; variant: 'error' | 'success' }>({ open: false, message: '', variant: 'error' });

  useEffect(() => {
    getIndividualChannelEnabled()
      .then(value => { setEnabled(value); setLoadError(false); })
      .catch(err => {
        setLoadError(true);
        setAlert({ open: true, variant: 'error', message: '读取开关状态失败：' + (err instanceof Error ? err.message : '请刷新重试') });
      })
      .finally(() => setLoading(false));
  }, []);

  const handleToggle = async (next: boolean) => {
    const previous = enabled;
    setEnabled(next);
    setSaving(true);
    try {
      await setIndividualChannelEnabled(next);
      setAlert({
        open: true,
        variant: 'success',
        message: next
          ? '已开启：登录页显示「个人报名通道」与「查询个人报名结果」，个人可提交并查询报名'
          : '已关闭：登录页隐藏个人报名与查询入口，相关接口同步停用；已有个人报名数据保留不变',
      });
    } catch (err) {
      setEnabled(previous);
      setAlert({ open: true, variant: 'error', message: '保存失败：' + (err instanceof Error ? err.message : '请重试') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 max-w-3xl">
      <div className="mb-4 sm:mb-6">
        <h2 className="text-lg sm:text-xl font-bold text-foreground">个人报名通道</h2>
        <p className="text-muted-foreground text-xs sm:text-sm mt-0.5">一个开关同时控制个人报名通道与个人报名查询的开放状态</p>
      </div>

      <Card className="border-0 shadow-sm mb-4">
        <CardContent className="p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${enabled ? 'bg-successbg text-successfg' : 'bg-muted text-muted-foreground'}`}>
              <UserRound className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-foreground">开放个人报名与查询</div>
                  <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                    {enabled
                      ? '开启中：未注册单位账号的个人可通过登录页入口报名，并凭身份证号与手机号查询报名结果。'
                      : '已关闭：登录页不再显示个人报名与查询入口，后端提交、照片上传与查询接口一并停用；已有报名数据与管理端统计不受影响。'}
                  </p>
                </div>
                <Switch checked={enabled} onCheckedChange={handleToggle} disabled={loading || saving || loadError} aria-label="开放个人报名与查询开关" className="shrink-0 mt-0.5" />
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="border-0 shadow-sm">
        <CardContent className="p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <ShieldCheck className="w-4 h-4 text-primary" />
            开关影响范围
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-lg bg-muted/50 px-3 py-2.5 flex items-start gap-2">
              <UserRound className="w-4 h-4 text-primary shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-medium text-foreground">个人报名通道</div>
                <div className="text-[11px] text-muted-foreground mt-0.5">登录页入口、照片上传与报名提交</div>
              </div>
            </div>
            <div className="rounded-lg bg-muted/50 px-3 py-2.5 flex items-start gap-2">
              <Search className="w-4 h-4 text-primary shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-medium text-foreground">个人报名查询</div>
                <div className="text-[11px] text-muted-foreground mt-0.5">登录页入口与报名结果查询接口</div>
              </div>
            </div>
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed">关闭后个人报名已有数据与单位报名仍统一管理，管理端在线报名清单、出场顺序、计分表与责任书均正常显示。</p>
        </CardContent>
      </Card>

      <CenterAlert open={alert.open} title="提示" message={alert.message} variant={alert.variant} onClose={() => setAlert(a => ({ ...a, open: false }))} />
    </div>
  );
}
