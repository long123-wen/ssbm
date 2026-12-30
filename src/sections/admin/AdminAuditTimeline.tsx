import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, Search, ChevronDown, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  ACTOR_LABELS,
  CATEGORY_LABELS,
  actionCategory,
  actionLabel,
  actorLabel,
  detailLabel,
  formatAuditTime,
  targetLabel,
  type AuditItem,
} from '@/lib/auditLabels';

const FILTERS = [
  { key: 'all', label: '全部记录' },
  { key: 'data', label: '数据变更' },
  { key: 'storage', label: '文件操作' },
  { key: 'auth', label: '登录安全' },
  { key: 'business', label: '业务操作' },
];

export default function AdminAuditTimeline() {
  const [items, setItems] = useState<AuditItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [category, setCategory] = useState('all');
  const [keyword, setKeyword] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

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

  const rows = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return items.map(item => ({
      item,
      action: actionLabel(item.action),
      category: actionCategory(item.action),
      actor: actorLabel(item.actor_type, item.actor_id),
      target: targetLabel(item),
      detail: detailLabel(item),
      time: formatAuditTime(item.created_at),
    })).filter(row => {
      if (category !== 'all' && row.category !== category) return false;
      if (!kw) return true;
      return [row.action, row.actor, row.target, row.detail, row.time]
        .some(text => text.toLowerCase().includes(kw));
    });
  }, [items, category, keyword]);

  return (
    <div className="p-4 lg:p-6 space-y-5 max-w-7xl mx-auto">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">数据变更审计</h2>
          <p className="text-sm text-muted-foreground mt-1">谁在什么时候做了什么操作，均以中文表格展示；点击「原始」可查看技术明细。</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`w-4 h-4 mr-2 ${loading ? 'animate-spin' : ''}`} />刷新
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">最近 100 条记录（共 {rows.length} 条匹配）</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {FILTERS.map(f => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setCategory(f.key)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                    category === f.key
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted/60 text-muted-foreground hover:bg-muted'
                  }`}
                >{f.label}</button>
              ))}
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                value={keyword}
                onChange={e => setKeyword(e.target.value)}
                placeholder="搜索操作、对象或内容"
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-md border border-border bg-background text-foreground outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>
          </div>

          {error && <div className="text-sm text-destructive py-4">{error}</div>}
          {loading && <div className="text-sm text-muted-foreground py-8 text-center">正在加载审计记录...</div>}
          {!loading && !error && rows.length === 0 && (
            <div className="text-sm text-muted-foreground py-8 text-center">暂无符合条件的审计记录</div>
          )}

          {!loading && !error && rows.length > 0 && (
            <div className="overflow-x-auto border border-border rounded-lg">
              <table className="w-full text-sm border-collapse min-w-[900px]">
                <thead>
                  <tr className="bg-muted/50 text-muted-foreground text-xs">
                    <th className="text-left font-medium px-3 py-2.5 whitespace-nowrap">操作时间</th>
                    <th className="text-left font-medium px-3 py-2.5 whitespace-nowrap">操作人</th>
                    <th className="text-left font-medium px-3 py-2.5 whitespace-nowrap">操作类型</th>
                    <th className="text-left font-medium px-3 py-2.5 whitespace-nowrap">操作对象</th>
                    <th className="text-left font-medium px-3 py-2.5">具体内容</th>
                    <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">原始记录</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(row => {
                    const expanded = expandedId === row.item.id;
                    return (
                      <AuditRow
                        key={row.item.id}
                        item={row.item}
                        action={row.action}
                        category={row.category}
                        actor={row.actor}
                        target={row.target}
                        detail={row.detail}
                        time={row.time}
                        expanded={expanded}
                        onToggle={() => setExpandedId(expanded ? null : row.item.id)}
                      />
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function AuditRow(props: {
  item: AuditItem;
  action: string;
  category: string;
  actor: string;
  target: string;
  detail: string;
  time: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { item, action, category, actor, target, detail, time, expanded, onToggle } = props;
  return (
    <>
      <tr className="border-t border-border hover:bg-muted/30 align-top">
        <td className="px-3 py-2.5 whitespace-nowrap text-xs text-muted-foreground tabular-nums">{time}</td>
        <td className="px-3 py-2.5 whitespace-nowrap text-xs">{actor}</td>
        <td className="px-3 py-2.5 whitespace-nowrap">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium">
            <span className={`w-1.5 h-1.5 rounded-full ${
              category === 'data' ? 'bg-primary' : category === 'storage' ? 'bg-amber-500' : category === 'auth' ? 'bg-emerald-500' : 'bg-sky-500'
            }`} />
            {action}
          </span>
        </td>
        <td className="px-3 py-2.5 text-xs font-medium break-all">{target}</td>
        <td className="px-3 py-2.5 text-xs text-muted-foreground break-all">{detail}</td>
        <td className="px-3 py-2.5 text-right whitespace-nowrap">
          <button
            type="button"
            onClick={onToggle}
            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
          >
            {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            原始
          </button>
        </td>
      </tr>
      {expanded && (
        <tr className="border-t border-border bg-muted/30">
          <td colSpan={6} className="px-4 py-3">
            <div className="text-[11px] text-muted-foreground space-y-1">
              <div>操作编码：{item.action} · 分类：{CATEGORY_LABELS[category] || category} · 操作人角色：{ACTOR_LABELS[item.actor_type] || item.actor_type}</div>
              <div>记录编号：{item.record_id || '—'} · 请求编号：{item.request_id}</div>
              <pre className="mt-2 text-[11px] whitespace-pre-wrap break-all bg-background border border-border rounded-md p-2">
                {JSON.stringify(item.metadata || {}, null, 2)}
              </pre>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
