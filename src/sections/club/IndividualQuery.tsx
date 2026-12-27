import { useState } from 'react';
import { ArrowLeft, BadgeCheck, CalendarDays, Clock, Loader2, Search, Trophy, UserRound } from 'lucide-react';
import BrandLogo from '@/components/BrandLogo';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CenterAlert } from '@/components/CenterAlert';
import { formatDeadlineValue } from '@/lib/deadline';
import { lookupErrorMessage } from '@/lib/errorMessages';
import { queryIndividualRegistration, type IndividualQueryResult } from '@/lib/individualRegistration';

interface Props {
  onBack: () => void;
  onToRegister?: () => void;
}

export default function IndividualQuery({ onBack, onToRegister }: Props) {
  const [idCard, setIdCard] = useState('');
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<IndividualQueryResult | null>(null);
  const [alert, setAlert] = useState({ open: false, message: '' });

  const handleQuery = async () => {
    const cleanedId = idCard.trim().toUpperCase();
    const cleanedPhone = phone.trim();
    if (!/^\d{17}[\dX]$/.test(cleanedId)) {
      return setAlert({ open: true, message: '请填写正确的 18 位身份证号' });
    }
    if (!/^1\d{10}$/.test(cleanedPhone)) {
      return setAlert({ open: true, message: '请填写报名时使用的 11 位手机号' });
    }
    setLoading(true);
    try {
      setResult(await queryIndividualRegistration(cleanedId, cleanedPhone));
    } catch (err) {
      const msg = err && typeof err === 'object' && 'message' in err
        ? lookupErrorMessage((err as { code?: string }).code, String((err as { message: string }).message))
        : '查询失败，请稍后重试';
      setAlert({ open: true, message: msg });
    } finally {
      setLoading(false);
    }
  };

  const totalItems = result?.records.reduce((sum, r) => sum + r.items.length, 0) || 0;

  return (
    <div className="min-h-screen bg-gradient-to-br from-background via-primary/5 to-background py-6 px-4">
      <div className="max-w-2xl mx-auto">
        <div className="flex items-center justify-between mb-5">
          <button onClick={onBack} className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors">
            <ArrowLeft className="w-4 h-4" /> 返回参赛单位登录
          </button>
          <div className="flex items-center gap-2">
            <BrandLogo size={32} radius={9} />
            <span className="font-semibold text-sm text-foreground">星跃跳绳赛事报名系统</span>
          </div>
        </div>

        <Card className="shadow-elevated border-border/50">
          <CardContent className="p-5 sm:p-7 space-y-5">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
                <Search className="w-6 h-6 text-primary" />
              </div>
              <div>
                <h1 className="text-xl font-bold text-foreground">个人报名查询</h1>
                <p className="text-sm text-muted-foreground mt-1">输入报名时填写的身份证号与联系电话，查询个人报名是否成功</p>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label>身份证号 <span className="text-dangerfg">*</span></Label>
                <Input className="mt-1.5" placeholder="18 位身份证号" maxLength={18}
                  value={idCard} onChange={e => setIdCard(e.target.value.toUpperCase().replace(/[^0-9X]/g, '').slice(0, 18))} />
              </div>
              <div>
                <Label>联系电话 <span className="text-dangerfg">*</span></Label>
                <Input className="mt-1.5" placeholder="报名时填写的 11 位手机号" maxLength={11}
                  value={phone} onChange={e => setPhone(e.target.value.replace(/\D/g, '').slice(0, 11))} />
              </div>
            </div>

            <Button size="lg" className="w-full h-11 text-base" disabled={loading} onClick={handleQuery}>
              {loading ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />查询中...</> : '查询报名结果'}
            </Button>

            {result && (
              <div className="pt-2 space-y-4">
                <div className="rounded-xl border border-border bg-muted/50 px-4 py-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-sm text-foreground">
                    <UserRound className="w-4 h-4 text-primary" />
                    <span className="font-medium">{result.name || '本人'}</span>
                    <span className="text-xs text-muted-foreground">{result.idCardMasked} · {result.phoneMasked}</span>
                  </div>
                  <span className="text-xs font-medium text-primary shrink-0">共 {totalItems} 项</span>
                </div>

                {!result.found ? (
                  <div className="rounded-xl border border-dashed border-border py-10 text-center space-y-3">
                    <div className="text-sm text-muted-foreground">未查询到个人报名记录</div>
                    <div className="text-xs text-muted-foreground">请核对身份证号与报名时填写的联系电话，或先完成个人报名</div>
                    {onToRegister && <Button variant="outline" size="sm" onClick={onToRegister}>去个人报名</Button>}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {result.records.map(comp => (
                      <div key={comp.competitionId} className="rounded-xl border border-border bg-card p-4 space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-2 min-w-0">
                            <Trophy className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                            <div className="min-w-0">
                              <div className="font-semibold text-foreground text-sm">{comp.competitionName}</div>
                              {(comp.startDate || comp.endDate) && (
                                <div className="text-xs text-muted-foreground mt-1 flex items-center gap-1">
                                  <CalendarDays className="w-3.5 h-3.5" />
                                  比赛日期：{formatDeadlineValue(comp.startDate)}{comp.endDate ? ` ~ ${formatDeadlineValue(comp.endDate)}` : ''}
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="space-y-2">
                          {comp.items.map(item => (
                            <div key={item.registrationId} className="rounded-lg bg-muted/50 px-3 py-2.5 flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <div className="text-sm font-medium text-foreground truncate">{item.eventName} · {item.groupName}</div>
                                <div className="text-xs text-muted-foreground mt-0.5 flex items-center gap-1">
                                  <Clock className="w-3 h-3" />提交时间：{item.createdAt ? item.createdAt.replace('T', ' ').slice(0, 19) : '-'}
                                </div>
                                {item.rejectReason && <div className="text-xs text-dangerfg mt-1">原因：{item.rejectReason}</div>}
                              </div>
                              <span className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${
                                item.status === 'confirmed'
                                  ? 'bg-successbg text-successfg'
                                  : item.status === 'rejected'
                                    ? 'bg-dangerbg text-dangerfg'
                                    : 'bg-warningbg text-warningfg'
                              }`}>
                                {item.status === 'confirmed' && <BadgeCheck className="w-3.5 h-3.5" />}
                                {item.statusLabel}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <CenterAlert open={alert.open} title="" message={alert.message} onClose={() => setAlert({ open: false, message: '' })} />
    </div>
  );
}
