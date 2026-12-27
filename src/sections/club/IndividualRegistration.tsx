import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, CheckCircle2, ChevronDown, ChevronUp, FileText, Loader2, Trophy, Upload, User } from 'lucide-react';
import BrandLogo from '@/components/BrandLogo';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CenterAlert } from '@/components/CenterAlert';
import { competitionStore, eventStore, groupStore } from '@/lib/store';
import { isCompetitionRegOpen, formatDeadlineValue } from '@/lib/deadline';
import { isGroupEligible } from '@/lib/groupMatcher';
import { getAgreementTitle, AGREEMENT_SUBTITLE, AGREEMENT_CLAUSES, AGREEMENT_CONCLUSION } from '@/lib/liabilityAgreement';
import { lookupErrorMessage } from '@/lib/errorMessages';
import { getCompetitionIdFromUrl, clearCompetitionParamFromUrl } from '@/lib/registrationLink';
import {
  uploadIndividualPhoto,
  submitIndividualRegistration,
  extractIndividualIdCardInfo,
  type IndividualPhotoKind,
} from '@/lib/individualRegistration';
import type { Competition, Event, EventGroup } from '@/types';

interface Props {
  onBack: () => void;
  onToQuery?: () => void;
}

interface PhotoState {
  url: string;
  preview: string;
  uploading: boolean;
  error: string;
}

const EMPTY_PHOTO: PhotoState = { url: '', preview: '', uploading: false, error: '' };

export default function IndividualRegistration({ onBack, onToQuery }: Props) {
  const [competitions, setCompetitions] = useState<Competition[]>([]);
  const [compLoading, setCompLoading] = useState(true);
  const [comp, setComp] = useState<Competition | null>(null);

  const [events, setEvents] = useState<Event[]>([]);
  const [groupsByEvent, setGroupsByEvent] = useState<Record<string, EventGroup[]>>({});
  const [dataLoading, setDataLoading] = useState(false);

  const [name, setName] = useState('');
  const [gender, setGender] = useState<'male' | 'female'>('male');
  const [birthDate, setBirthDate] = useState('');
  const [idCard, setIdCard] = useState('');
  const [phone, setPhone] = useState('');
  const [avatar, setAvatar] = useState<PhotoState>(EMPTY_PHOTO);
  const [idCardPhoto, setIdCardPhoto] = useState<PhotoState>(EMPTY_PHOTO);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [agreed, setAgreed] = useState(false);
  const [showAgreement, setShowAgreement] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [alert, setAlert] = useState<{ open: boolean; title: string; message: string; variant: 'error' | 'success' }>({ open: false, title: '', message: '', variant: 'error' });
  const [doneCount, setDoneCount] = useState(0);

  useEffect(() => {
    competitionStore.getAll().then(list => {
      const open = list.filter(isCompetitionRegOpen);
      setCompetitions(open);
      const linkedId = getCompetitionIdFromUrl();
      const matched = linkedId ? open.find(c => c.id === linkedId) : null;
      if (matched) {
        setComp(matched);
        clearCompetitionParamFromUrl();
      }
    }).catch(() => setCompetitions([])).finally(() => setCompLoading(false));
  }, []);

  useEffect(() => {
    if (!comp) return;
    let active = true;
    setDataLoading(true);
    eventStore.getByCompetition(comp.id).then(async list => {
      const pairs = await Promise.all(list.map(async ev => [ev.id, await groupStore.getByEvent(ev.id)] as const));
      if (!active) return;
      setEvents(list.filter(ev => ev.isIndividual !== false && Number(ev.maxAthletes) <= 1));
      setGroupsByEvent(Object.fromEntries(pairs));
    }).catch(() => { if (active) setEvents([]); }).finally(() => { if (active) setDataLoading(false); });
    return () => { active = false; };
  }, [comp]);

  const handleIdCardChange = (value: string) => {
    const cleaned = value.toUpperCase().replace(/[^0-9X]/g, '').slice(0, 18);
    setIdCard(cleaned);
    const info = extractIndividualIdCardInfo(cleaned);
    if (info) {
      setBirthDate(info.birthDate);
      setGender(info.gender);
    }
  };

  const handlePhoto = async (kind: IndividualPhotoKind, file?: File) => {
    if (!file || !comp) return;
    const setState = kind === 'avatar' ? setAvatar : setIdCardPhoto;
    setState(prev => ({ ...prev, uploading: true, error: '' }));
    const preview = URL.createObjectURL(file);
    try {
      const url = await uploadIndividualPhoto(comp.id, kind, file);
      setState({ url, preview, uploading: false, error: '' });
    } catch (err) {
      setState({ url: '', preview, uploading: false, error: err instanceof Error ? err.message : '照片上传失败' });
    }
  };

  const eligibleOptions = useMemo(() => {
    if (!comp || !birthDate) return [];
    return events.map(ev => {
      const groups = (groupsByEvent[ev.id] || []).filter(g =>
        String(g.gender || '').toLowerCase() !== 'mixed' && !g.name.includes('混合') &&
        isGroupEligible(g, birthDate, gender, comp.startDate, ev.maxAthletes, true));
      return groups.length ? { event: ev, groups } : null;
    }).filter((x): x is { event: Event; groups: EventGroup[] } => Boolean(x));
  }, [comp, events, groupsByEvent, birthDate, gender]);

  const selectedItems = useMemo(() =>
    Object.entries(selected).filter(([, checked]) => checked).map(([key]) => {
      const [eventId, groupId] = key.split('|');
      return { eventId, groupId };
    }), [selected]);

  const toggleItem = (eventId: string, groupId: string) => {
    const key = `${eventId}|${groupId}`;
    setSelected(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSubmit = async () => {
    if (!comp) return;
    if (!name.trim()) return setAlert({ open: true, title: '', message: '请填写真实姓名', variant: 'error' });
    if (!/^\d{17}[\dX]$/.test(idCard)) return setAlert({ open: true, title: '', message: '请填写正确的 18 位身份证号', variant: 'error' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return setAlert({ open: true, title: '', message: '请填写出生日期', variant: 'error' });
    if (!/^1\d{10}$/.test(phone)) return setAlert({ open: true, title: '', message: '请填写 11 位联系电话', variant: 'error' });
    if (!avatar.url || !idCardPhoto.url) return setAlert({ open: true, title: '', message: '免冠照片和身份证照片均为必填，请上传后再提交', variant: 'error' });
    if (selectedItems.length === 0) return setAlert({ open: true, title: '', message: '请至少选择 1 个可报的个人项目', variant: 'error' });
    if (!agreed) return setAlert({ open: true, title: '', message: '请先阅读并同意《自愿参赛安全承诺责任书》', variant: 'error' });
    setSubmitting(true);
    try {
      const res = await submitIndividualRegistration({
        competitionId: comp.id,
        name: name.trim(),
        gender,
        birthDate,
        idCard,
        phone,
        avatarUrl: avatar.url,
        idCardPhoto: idCardPhoto.url,
        agreed: true,
        items: selectedItems,
      });
      setDoneCount(res.created);
      setAlert({ open: true, title: '报名成功', message: `已成功提交 ${res.created} 个报名项目，数据与单位报名实时同步`, variant: 'success' });
    } catch (err) {
      const msg = err && typeof err === 'object' && 'message' in err
        ? lookupErrorMessage((err as { code?: string }).code, String((err as { message: string }).message))
        : '提交失败，请重试';
      setAlert({ open: true, title: '', message: msg, variant: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  const resetForm = () => {
    setDoneCount(0);
    setName(''); setGender('male'); setBirthDate(''); setIdCard(''); setPhone('');
    setAvatar(EMPTY_PHOTO); setIdCardPhoto(EMPTY_PHOTO); setSelected({}); setAgreed(false);
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-background via-primary/5 to-background py-6 px-4">
      <div className="max-w-3xl mx-auto">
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
          <CardContent className="p-5 sm:p-7 space-y-6">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
                <User className="w-6 h-6 text-primary" />
              </div>
              <div>
                <h1 className="text-xl font-bold text-foreground">个人报名通道</h1>
                <p className="text-sm text-muted-foreground mt-1">无需单位账号，填写本人信息并上传照片即可报名，数据与单位报名同步</p>
              </div>
            </div>

            {!comp ? (
              <div>
                <h2 className="font-semibold text-foreground mb-3">1. 选择赛事</h2>
                {compLoading ? (
                  <div className="py-10 flex justify-center text-muted-foreground"><Loader2 className="w-6 h-6 animate-spin" /></div>
                ) : competitions.length === 0 ? (
                  <div className="py-10 text-center text-sm text-muted-foreground">当前暂无开放报名的赛事</div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {competitions.map(item => (
                      <button key={item.id} onClick={() => { setComp(item); resetForm(); }}
                        className="text-left rounded-xl border border-border bg-card p-4 hover:border-primary hover:shadow-md transition-all">
                        <div className="font-semibold text-foreground">{item.name}</div>
                        <div className="text-xs text-muted-foreground mt-1">
                          {item.startDate ? `比赛日期：${formatDeadlineValue(item.startDate)}` : ''}
                          {item.registrationDeadline ? ` · 报名截止：${formatDeadlineValue(item.registrationDeadline)}` : ''}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : doneCount > 0 ? (
              <div className="rounded-xl bg-successbg/60 border border-successbg p-6 text-center space-y-3">
                <CheckCircle2 className="w-12 h-12 text-successfg mx-auto" />
                <div className="font-semibold text-foreground">报名已提交（{doneCount} 个项目）</div>
                <p className="text-sm text-muted-foreground">报名信息已与单位报名合并到本赛事统一名单</p>
                <div className="flex flex-wrap justify-center gap-2 pt-2">
                  {onToQuery && <Button onClick={onToQuery}>查询我的报名</Button>}
                  <Button variant="outline" onClick={resetForm}>继续为本人添加项目</Button>
                  <Button variant="outline" onClick={() => setComp(null)}>切换赛事</Button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between rounded-xl bg-muted/70 px-4 py-3">
                  <div className="flex items-center gap-2 text-sm">
                    <Trophy className="w-4 h-4 text-primary" />
                    <span className="font-medium text-foreground">{comp.name}</span>
                  </div>
                  <button onClick={() => setComp(null)} className="text-xs text-primary hover:underline">切换赛事</button>
                </div>

                {/* 个人信息：不可省 */}
                <section className="space-y-4">
                  <h2 className="font-semibold text-foreground">2. 填写个人信息 <span className="text-xs font-normal text-dangerfg">（信息与照片均为必填）</span></h2>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <Label>真实姓名 <span className="text-dangerfg">*</span></Label>
                      <Input className="mt-1.5" placeholder="与身份证一致" value={name} onChange={e => setName(e.target.value)} maxLength={40} />
                    </div>
                    <div>
                      <Label>身份证号 <span className="text-dangerfg">*</span></Label>
                      <Input className="mt-1.5" placeholder="18 位身份证号" value={idCard} onChange={e => handleIdCardChange(e.target.value)} maxLength={18} />
                    </div>
                    <div>
                      <Label>性别 <span className="text-dangerfg">*</span></Label>
                      <div className="flex gap-2 mt-1.5">
                        {(['male', 'female'] as const).map(g => (
                          <button key={g} type="button" onClick={() => setGender(g)}
                            className={`flex-1 h-10 rounded-md border text-sm transition-colors ${gender === g ? 'bg-primary text-primary-foreground border-primary' : 'bg-card text-muted-foreground border-border'}`}>
                            {g === 'male' ? '男' : '女'}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <Label>出生日期 <span className="text-dangerfg">*</span></Label>
                      <Input type="date" className="mt-1.5" value={birthDate} onChange={e => setBirthDate(e.target.value)} />
                    </div>
                    <div>
                      <Label>联系电话 <span className="text-dangerfg">*</span></Label>
                      <Input className="mt-1.5" placeholder="11 位手机号" value={phone} onChange={e => setPhone(e.target.value.replace(/\D/g, '').slice(0, 11))} />
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    {([
                      { kind: 'avatar' as const, label: '免冠照片', state: avatar, setState: setAvatar },
                      { kind: 'idcard' as const, label: '身份证照片', state: idCardPhoto, setState: setIdCardPhoto },
                    ]).map(p => (
                      <div key={p.kind} className="rounded-xl border border-border bg-muted/40 p-3">
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-sm font-medium text-foreground">{p.label} <span className="text-dangerfg">*</span></span>
                          {p.state.url && <Check className="w-4 h-4 text-successfg" />}
                        </div>
                        <label className="flex items-center gap-3 cursor-pointer">
                          <div className="w-16 h-16 rounded-lg bg-card border border-border flex items-center justify-center overflow-hidden shrink-0">
                            {p.state.preview ? <img src={p.state.preview} alt={p.label} className="w-full h-full object-cover" /> : <Upload className="w-5 h-5 text-muted-foreground" />}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {p.state.uploading ? '上传中...' : p.state.url ? '已上传，点击可重选' : '点击选择图片并自动压缩'}
                            {p.state.error && <div className="text-dangerfg mt-1">{p.state.error}</div>}
                          </div>
                          <input type="file" accept="image/*" className="hidden" disabled={p.state.uploading}
                            onChange={e => handlePhoto(p.kind, e.target.files?.[0])} />
                        </label>
                      </div>
                    ))}
                  </div>
                </section>

                {/* 个人项目 */}
                <section className="space-y-3">
                  <div className="flex items-baseline justify-between">
                    <h2 className="font-semibold text-foreground">3. 选择报名项目 <span className="text-xs font-normal text-dangerfg">（可多选）</span></h2>
                    <span className="text-xs text-muted-foreground">已选 {selectedItems.length} 项</span>
                  </div>
                  {!birthDate ? (
                    <div className="rounded-xl border border-dashed border-border py-8 text-center text-sm text-muted-foreground">填写身份证号或出生日期后自动匹配可报组别</div>
                  ) : dataLoading ? (
                    <div className="py-8 flex justify-center text-muted-foreground"><Loader2 className="w-6 h-6 animate-spin" /></div>
                  ) : eligibleOptions.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-border py-8 text-center text-sm text-muted-foreground">当前个人信息暂无可报的个人项目组别，请核对出生日期与性别</div>
                  ) : (
                    <div className="space-y-3">
                      {eligibleOptions.map(({ event, groups }) => (
                        <div key={event.id} className="rounded-xl border border-border bg-card p-4">
                          <div className="font-medium text-foreground text-sm">{event.name}</div>
                          <div className="flex flex-wrap gap-2 mt-2.5">
                            {groups.map(group => {
                              const key = `${event.id}|${group.id}`;
                              const checked = Boolean(selected[key]);
                              return (
                                <button key={group.id} type="button" onClick={() => toggleItem(event.id, group.id)}
                                  className={`px-3 py-1.5 rounded-full text-xs border transition-colors ${checked ? 'bg-primary text-primary-foreground border-primary' : 'bg-muted/50 text-muted-foreground border-border hover:border-primary'}`}>
                                  {checked ? '✓ ' : ''}{group.name}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* 责任书确认 */}
                <section className="rounded-xl border border-border bg-muted/40 p-4 space-y-3">
                  <button type="button" onClick={() => setShowAgreement(v => !v)}
                    className="flex items-center gap-2 text-sm font-medium text-foreground w-full text-left">
                    <FileText className="w-4 h-4 text-primary" />
                    <span>{getAgreementTitle(comp.name)} · {AGREEMENT_SUBTITLE}</span>
                    {showAgreement ? <ChevronUp className="w-4 h-4 ml-auto" /> : <ChevronDown className="w-4 h-4 ml-auto" />}
                  </button>
                  {showAgreement && (
                    <div className="text-xs text-muted-foreground leading-relaxed space-y-2 max-h-52 overflow-y-auto rounded-lg bg-card p-3 border border-border">
                      <p>本人自愿参加本次跳绳比赛，并确认所填个人信息真实准确。</p>
                      {AGREEMENT_CLAUSES.map(c => <p key={c.no}>{c.no}. {c.text}</p>)}
                      <p>{AGREEMENT_CONCLUSION}</p>
                    </div>
                  )}
                  <label className="flex items-center gap-2 text-sm text-foreground cursor-pointer">
                    <input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} className="w-4 h-4 accent-[hsl(var(--primary))]" />
                    我已阅读并同意《自愿参赛安全承诺责任书》
                  </label>
                </section>

                <Button size="lg" className="w-full h-11 text-base" disabled={submitting} onClick={handleSubmit}>
                  {submitting ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />提交中...</> : '提交个人报名'}
                </Button>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <CenterAlert open={alert.open} title={alert.title} message={alert.message} variant={alert.variant} onClose={() => setAlert(a => ({ ...a, open: false }))} />
    </div>
  );
}
