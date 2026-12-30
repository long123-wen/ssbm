import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, ShieldCheck, UserRound, Database, Clock3 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

type AuditItem = {
  id: string;
  actor_type: string;
  actor_id: string | null;
  action: string;
  table_name: string | null;
  record_id: string | null;
  request_id: string;
  metadata: Record<string, unknown>;
  created_at: string;
};

const labels: Record<string, string> = {
  'auth.login': '登录系统',
  'auth.club.password_changed': '修改俱乐部密码',
  'club.registration.create': '创建报名',
  'club.registration.replace': '替换报名清单',
  'club.registration.batch': '批量创建报名',
  'admin.registration.review': '审核报名',
  'admin.registration.manage': '管理报名',
  'individual.registration.create': '个人报名',
  'individual.channel.config.set': '修改个人报名开关',
};

function formatTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false });
}

function describe(item: AuditItem) {
  const label = labels[item.action] || item.action;
  const target = [item.table_name, item.record_id].filter(Boolean).join(' / ');
  return target ? `${label} · ${target}` : label;
}

export default function AdminAuditTimeline() {
  const [items, setItems] = useState<AuditItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/admin/audit-logs?limit=100');
      const body = await response.json() as { data?: { items?: AuditItem[] }; error?: { message?: string } };
      if (!response.ok || body.error) throw new Error(body.error?.message || '审计记录加载失败');
      setItems(body.data?.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : '审计记录加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <div className="p-4 lg:p-6 space-y-5 max-w-5xl mx-auto">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">数据变更审计时间线</h2>
          <p className="text-sm text-muted-foreground mt-1">记录管理员、系统和公开报名入口的关键业务变更。</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`w-4 h-4 mr-2 ${loading ? 'animate-spin' : ''}`} />刷新
        </Button>
      </div>
      <Card>
        <CardHeader><CardTitle className="text-base">最近 100 条记录</CardTitle></CardHeader>
        <CardContent>
          {error && <div className="text-sm text-destructive py-4">{error}</div>}
          {!loading && !error && items.length === 0 && <div className="text-sm text-muted-foreground py-8 text-center">暂无审计记录</div>}
          <div className="relative space-y-4">
            {items.map(item => (
              <div key={item.id} className="flex gap-3 border-l-2 border-primary/20 pl-4 py-1">
                <div className="-ml-[25px] mt-0.5 w-7 h-7 rounded-full bg-primary/10 text-primary flex items-center justify-center">
                  {item.actor_type === 'admin' ? <ShieldCheck className="w-3.5 h-3.5" /> : item.actor_type === 'system' ? <Database className="w-3.5 h-3.5" /> : <UserRound className="w-3.5 h-3.5" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-medium text-sm">{describe(item)}</span>
                    <span className="text-xs text-muted-foreground">{item.actor_type}</span>
                  </div>
                  <div className="text-xs text-muted-foreground mt-1 flex items-center gap-1"><Clock3 className="w-3 h-3" />{formatTime(item.created_at)} · 请求 {item.request_id}</div>
                  {Object.keys(item.metadata || {}).length > 0 && <pre className="mt-2 text-[11px] whitespace-pre-wrap break-all bg-muted/50 rounded-md p-2">{JSON.stringify(item.metadata, null, 2)}</pre>}
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
