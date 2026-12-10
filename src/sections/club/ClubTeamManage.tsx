import { useState, useEffect, useMemo } from 'react';
import { Plus, Edit2, Trash2, UserCheck, GraduationCap, User, Camera, X, AlertCircle, CheckCircle, ImageIcon, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from 'sonner';
import { CenterAlert } from '@/components/CenterAlert';
import { leaderStore, coachStore, athleteStore } from '@/lib/store';
import { supabase } from '@/lib/supabase';
import { validateIdCard, extractBirthDate, extractGender } from '@/lib/idCardValidator';
import { compressImageFile } from '@/lib/imageCompress';
import ClubAthleteBatchDialog from './ClubAthleteBatchDialog';
import type { TeamLeader, Coach, Athlete } from '@/types';

interface Props { clubId: string; competitionId: string; teamProfileId: string }

export default function ClubTeamManage({ clubId, competitionId, teamProfileId }: Props) {
  const [leaders, setLeaders] = useState<TeamLeader[]>([]);
  const [coaches, setCoaches] = useState<Coach[]>([]);
  const [athletes, setAthletes] = useState<Athlete[]>([]);

  // Leader dialog
  const [lDialog, setLDialog] = useState(false);
  const [lEdit, setLEdit] = useState<TeamLeader | null>(null);
  const [lForm, setLForm] = useState({ name: '', phone: '', position: '' });

  // Coach dialog
  const [cDialog, setCDialog] = useState(false);
  const [cEdit, setCEdit] = useState<Coach | null>(null);
  const [cForm, setCForm] = useState({ name: '', phone: '' });

  // Athlete dialog
  const [aDialog, setADialog] = useState(false);
  const [aEdit, setAEdit] = useState<Athlete | null>(null);
  const [aForm, setAForm] = useState({ name: '', gender: 'male', birthDate: '', idCard: '' });
  const [idCardError, setIdCardError] = useState<string | null>(null);
  const [idCardTouched, setIdCardTouched] = useState(false);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarUploading, setAvatarUploading] = useState(false);
  // 身份证照片（必填，敏感信息，走需登录鉴权的 storage 路径）
  const [idCardFile, setIdCardFile] = useState<File | null>(null);
  const [idCardPreview, setIdCardPreview] = useState<string | null>(null);
  const [idCardPhotoUploading, setIdCardPhotoUploading] = useState(false);
  const [deleteAthleteId, setDeleteAthleteId] = useState<string | null>(null);
  // 批量上传运动员弹窗
  const [batchDialog, setBatchDialog] = useState(false);
  const [inheriting, setInheriting] = useState(false);
  // 从历史赛事导入运动员（服务端只增不改不删、幂等）
  const handleInheritAthletes = async () => {
    setInheriting(true);
    try {
      const result = await athleteStore.inherit(competitionId, teamProfileId);
      if (result.copied > 0) {
        toast.success(`已从往期赛事导入 ${result.copied} 名运动员`);
        load();
      } else {
        toast.info('没有可导入的往期运动员，或已全部导入');
      }
    } catch (e: any) {
      toast.error('导入失败：' + (e?.message || '未知错误'));
    } finally {
      setInheriting(false);
    }
  };
  // 居中提示（必填校验），比角落 toast 更醒目
  const [alertMsg, setAlertMsg] = useState<string | null>(null);
  const showAlert = (message: string) => setAlertMsg(message);

  const [deleteCoachId, setDeleteCoachId] = useState<string | null>(null);
  const [deleteLeaderId, setDeleteLeaderId] = useState<string | null>(null);

  // 按赛事+俱乐部+队伍三维度加载数据（多队伍数据隔离）
  const load = () => {
    Promise.all([
      leaderStore.getByCompetitionClubAndTeam(competitionId, clubId, teamProfileId),
      coachStore.getByCompetitionClubAndTeam(competitionId, clubId, teamProfileId),
      athleteStore.getByCompetitionClubAndTeam(competitionId, clubId, teamProfileId),
    ]).then(([l, c, a]) => {
      setLeaders(l);
      setCoaches(c);
      setAthletes(a);
    });
  };
  useEffect(load, [clubId, competitionId, teamProfileId]);

  // Leader
  const saveLeader = async () => {
    if (!lForm.name || !lForm.phone) return;
    try {
      if (lEdit) await leaderStore.update(lEdit.id, lForm);
      else await leaderStore.create({ clubId, competitionId, teamProfileId, ...lForm });
      setLDialog(false); load();
    } catch (err: any) {
      // 后端限报（PERSONNEL_LIMIT_EXCEEDED 等）必须让用户看到原因
      console.error('领队保存失败:', err);
      showAlert('保存失败：' + (err?.message || err?.details || err?.hint || '未知错误'));
    }
  };
  const openLeader = (l?: TeamLeader) => {
    setLEdit(l || null);
    setLForm(l ? { name: l.name, phone: l.phone, position: l.position || '' } : { name: '', phone: '', position: '' });
    setLDialog(true);
  };

  // Coach
  const saveCoach = async () => {
    if (!cForm.name) return;
    try {
      if (cEdit) await coachStore.update(cEdit.id, cForm);
      else await coachStore.create({ clubId, competitionId, teamProfileId, ...cForm });
      setCDialog(false); load();
    } catch (err: any) {
      // 后端限报（PERSONNEL_LIMIT_EXCEEDED 等）必须让用户看到原因
      console.error('教练保存失败:', err);
      showAlert('保存失败：' + (err?.message || err?.details || err?.hint || '未知错误'));
    }
  };
  const openCoach = (c?: Coach) => {
    setCEdit(c || null);
    setCForm(c ? { name: c.name, phone: c.phone } : { name: '', phone: '' });
    setCDialog(true);
  };

  // Athlete
  const handleIdCardBlur = () => {
    setIdCardTouched(true);
    if (!aForm.idCard.trim()) {
      setIdCardError('请输入身份证号码');
    } else {
      const result = validateIdCard(aForm.idCard);
      setIdCardError(result.valid ? null : (result.error || '身份证号不合法'));

      // 自动填充出生日期和性别
      if (result.valid) {
        const birth = extractBirthDate(aForm.idCard);
        const gender = extractGender(aForm.idCard);
        const updates: any = {};
        if (birth) updates.birthDate = birth;
        if (gender) updates.gender = gender;
        if (Object.keys(updates).length > 0) {
          setAForm(p => ({ ...p, ...updates }));
        }
      }
    }
  };

  const handleIdCardChange = (value: string) => {
    setAForm(p => ({ ...p, idCard: value }));
    if (idCardTouched) {
      const result = validateIdCard(value);
      setIdCardError(result.valid ? null : (result.error || '身份证号不合法'));
    }
  };

  const handleAvatarChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // 校验格式
    const validTypes = ['image/jpeg', 'image/png'];
    if (!validTypes.includes(file.type)) {
      e.target.value = '';
      showAlert('免冠照片仅支持 JPG 或 PNG 格式，请重新选择');
      return;
    }

    // 不限制原图大小：上传前统一压缩到头像尺寸，超大图由浏览器解码压缩（约几秒）
    setAvatarFile(file);
    const preview = URL.createObjectURL(file);
    setAvatarPreview(preview);
  };

  const clearAvatar = () => {
    setAvatarFile(null);
    setAvatarPreview(null);
    if (aEdit) {
      // 清除已有照片
      aEdit.avatarUrl = undefined;
    }
  };

  const handleIdCardPhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const validTypes = ['image/jpeg', 'image/png'];
    if (!validTypes.includes(file.type)) {
      e.target.value = '';
      showAlert('身份证照片仅支持 JPG 或 PNG 格式，请重新选择');
      return;
    }
    // 不限制原图大小：上传前统一压缩到 1200px，保留证件文字清晰度
    setIdCardFile(file);
    setIdCardPreview(URL.createObjectURL(file));
  };

  const clearIdCardPhoto = () => {
    setIdCardFile(null);
    setIdCardPreview(null);
  };

  const saveAthlete = async () => {
    if (!aForm.name || !aForm.birthDate) {
      showAlert('请填写姓名和出生日期');
      return;
    }

    // 身份证校验
    if (aForm.idCard.trim()) {
      const result = validateIdCard(aForm.idCard);
      if (!result.valid) {
        setIdCardTouched(true);
        setIdCardError(result.error || '身份证号不合法');
        showAlert('身份证号校验失败：' + result.error);
        return;
      }
    }

    // 免冠照片必填：新增必须有，编辑时已有旧照片或本次新选也可通过
    if (!avatarFile && !(aEdit && aEdit.avatarUrl)) {
      showAlert('请上传免冠照片（必填）');
      return;
    }
    // 身份证照片必填：新增运动员必须有，编辑时若已有旧照片或本次新选也可通过
    if (!idCardFile && !(aEdit && aEdit.idCardPhoto)) {
      showAlert('请上传身份证照片（必填）');
      return;
    }

    try {
      let avatarUrl = aEdit?.avatarUrl || undefined;
      let idCardPhoto = aEdit?.idCardPhoto || undefined;

      // 上传照片
      if (avatarFile) {
        setAvatarUploading(true);
        try {
          const fileExt = avatarFile.name.split('.').pop()?.toLowerCase() || 'jpg';
          const fileName = `${clubId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${fileExt}`;

          // 压缩到头像尺寸再上传（480px / ~30KB），2MB 原图直传要 5-10 秒
          const compressed = await compressImageFile(avatarFile);
          const { data: uploadData, error: uploadErr } = await supabase.storage
            .from('athlete-avatars')
            .upload(fileName, compressed, { upsert: true, contentType: compressed.type || 'image/jpeg' });

          if (uploadErr) throw uploadErr;

          // 获取公开URL
          const { data: urlData } = supabase.storage
            .from('athlete-avatars')
            .getPublicUrl(fileName);

          avatarUrl = urlData.publicUrl;

          // 删除旧照片（如果有）——后台清理，不阻塞保存
          if (aEdit?.avatarUrl && aEdit.avatarUrl.includes('athlete-avatars')) {
            try {
              const oldPath = new URL(aEdit.avatarUrl).pathname.split('/athlete-avatars/')[1];
              if (oldPath) {
                void supabase.storage.from('athlete-avatars').remove([oldPath]);
              }
            } catch { /* 忽略旧文件删除错误 */ }
          }
        } catch (uploadErr: any) {
          // 不再回退 base64：大图 base64 会让数据库写入触发 413，报出误导性的「上传内容超过大小限制」
          console.error('免冠照片上传失败:', uploadErr);
          throw new Error('免冠照片上传失败，请重试或换一张图片');
        } finally {
          setAvatarUploading(false);
        }
      } else if (aEdit && avatarPreview === null && aEdit.avatarUrl) {
        // 用户清除了照片
        avatarUrl = undefined;
      }

      // 上传身份证照片（敏感）：路径 idcard/<clubId>/... 与头像区分，复用同一 bucket 的登录鉴权
      if (idCardFile) {
        setIdCardPhotoUploading(true);
        try {
          const fileExt = idCardFile.name.split('.').pop()?.toLowerCase() || 'jpg';
          // 证件照保留较高分辨率（最长边 1200px），确保文字清晰
          const compressed = await compressImageFile(idCardFile, 1200, 0.85);
          const fileName = `idcard/${clubId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${fileExt}`;
          const { data: uploadData, error: uploadErr } = await supabase.storage
            .from('athlete-avatars')
            .upload(fileName, compressed, { upsert: true, contentType: compressed.type || 'image/jpeg' });
          if (uploadErr) throw uploadErr;
          const { data: urlData } = supabase.storage.from('athlete-avatars').getPublicUrl(fileName);
          idCardPhoto = urlData.publicUrl;
          // 删除旧证件照（后台清理，不阻塞）
          if (aEdit?.idCardPhoto && aEdit.idCardPhoto.includes('athlete-avatars')) {
            try {
              const oldPath = new URL(aEdit.idCardPhoto).pathname.split('/athlete-avatars/')[1];
              if (oldPath) void supabase.storage.from('athlete-avatars').remove([oldPath]);
            } catch { /* 忽略 */ }
          }
        } catch (uploadErr: any) {
          console.error('身份证照片上传失败:', uploadErr);
          throw new Error('身份证照片上传失败，请重试或换一张图片');
        } finally {
          setIdCardPhotoUploading(false);
        }
      }

      if (aEdit) {
        await athleteStore.update(aEdit.id, {
          ...aForm,
          gender: aForm.gender as any,
          avatarUrl: avatarUrl as any,
          idCardPhoto: idCardPhoto as any,
        } as any);
      } else {
        await athleteStore.create({
          clubId,
          competitionId,
          teamProfileId,
          ...aForm,
          gender: aForm.gender as any,
          avatarUrl: avatarUrl as any,
          idCardPhoto: idCardPhoto as any,
        } as any);
      }
      setADialog(false); load();
    } catch (err: any) {
      console.error('运动员保存失败:', err);
      const msg = err?.message || err?.details || err?.hint || '未知错误';
      toast.error('保存失败：' + msg);
    }
  };

  // 确认删除运动员
  const confirmDeleteAthlete = async () => {
    if (!deleteAthleteId) return;
    try {
      await athleteStore.delete(deleteAthleteId);
      load();
      toast.success('运动员已删除');
    } catch (err: any) {
      toast.error('删除失败：' + (err?.message || '未知错误'));
    }
    setDeleteAthleteId(null);
  };

  // 确认删除教练
  const confirmDeleteCoach = async () => {
    if (!deleteCoachId) return;
    try {
      await coachStore.delete(deleteCoachId);
      load();
      toast.success('教练员已删除');
    } catch (err: any) {
      toast.error('删除失败：' + (err?.message || '未知错误'));
    }
    setDeleteCoachId(null);
  };

  // 确认删除领队
  const confirmDeleteLeader = async () => {
    if (!deleteLeaderId) return;
    try {
      await leaderStore.delete(deleteLeaderId);
      load();
      toast.success('领队已删除');
    } catch (err: any) {
      toast.error('删除失败：' + (err?.message || '未知错误'));
    }
    setDeleteLeaderId(null);
  };
  const openAthlete = (a?: Athlete) => {
    setAEdit(a || null);
    setAForm(a ? { name: a.name, gender: a.gender, birthDate: a.birthDate, idCard: a.idCard || '' } : { name: '', gender: 'male', birthDate: '', idCard: '' });
    setIdCardError(null);
    setIdCardTouched(false);
    setAvatarFile(null);
    setAvatarPreview(a?.avatarUrl || null);
    setIdCardFile(null);
    setIdCardPreview(a?.idCardPhoto || null);
    setADialog(true);
  };

  // 顶部 3 张统计卡片（依赖 3 个 list 长度，未变时复用同一引用）
  const summaryCards = useMemo(() => [
    { label: '领队', count: leaders.length, icon: <UserCheck className="w-4 h-4 sm:w-5 sm:h-5" />, color: 'blue' },
    { label: '教练员', count: coaches.length, icon: <GraduationCap className="w-4 h-4 sm:w-5 sm:h-5" />, color: 'emerald' },
    { label: '运动员', count: athletes.length, icon: <User className="w-4 h-4 sm:w-5 sm:h-5" />, color: 'violet' },
  ], [leaders.length, coaches.length, athletes.length]);

  return (
    <div className="p-4 sm:p-6">
      <div className="mb-4 sm:mb-6">
        <h2 className="text-lg sm:text-xl font-bold text-foreground">团队管理</h2>
        <p className="text-muted-foreground text-xs sm:text-sm mt-0.5">管理领队、教练员和运动员信息</p>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-3 gap-2 sm:gap-4 mb-4 sm:mb-6">
        {summaryCards.map(s => (
          <Card key={s.label} className="bg-card border-0 shadow-sm">
            <CardContent className="p-2.5 sm:p-4 flex flex-col sm:flex-row items-center sm:gap-3 gap-1 text-center sm:text-left">
              <div className={`w-8 h-8 sm:w-10 sm:h-10 rounded-lg bg-${s.color}-50 flex items-center justify-center text-${s.color}-600 shrink-0`}>
                {s.icon}
              </div>
              <div>
                <div className="text-xl sm:text-2xl font-bold text-foreground">{s.count}</div>
                <div className="text-xs sm:text-sm text-muted-foreground">{s.label}</div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Tabs defaultValue="athletes" className="bg-card rounded-xl shadow-sm">
        <div className="px-3 sm:px-5 pt-3 sm:pt-4 border-b border-border">
          <TabsList className="bg-muted w-full sm:w-auto">
            <TabsTrigger value="athletes" className="flex-1 sm:flex-none">运动员</TabsTrigger>
            <TabsTrigger value="coaches" className="flex-1 sm:flex-none">教练员</TabsTrigger>
            <TabsTrigger value="leaders" className="flex-1 sm:flex-none">领队</TabsTrigger>
          </TabsList>
        </div>

        <AthletesTab
          athletes={athletes}
          onAdd={() => openAthlete()}
          onBatch={() => setBatchDialog(true)}
          onInherit={handleInheritAthletes}
          inheriting={inheriting}
          onEdit={openAthlete}
          onDelete={setDeleteAthleteId}
        />

        <CoachesTab
          coaches={coaches}
          onAdd={() => openCoach()}
          onEdit={openCoach}
          onDelete={setDeleteCoachId}
        />

        <LeadersTab
          leaders={leaders}
          onAdd={() => openLeader()}
          onEdit={openLeader}
          onDelete={setDeleteLeaderId}
        />
      </Tabs>

      {/* 批量上传运动员弹窗 */}
      <ClubAthleteBatchDialog
        open={batchDialog}
        onOpenChange={setBatchDialog}
        clubId={clubId}
        competitionId={competitionId}
        teamProfileId={teamProfileId}
        onDone={() => { load(); toast.success('批量导入完成'); }}
      />

      {/* Leader Dialog */}
      <Dialog open={lDialog} onOpenChange={setLDialog}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-sm">
          <DialogHeader><DialogTitle>{lEdit ? '编辑领队' : '添加领队'}</DialogTitle></DialogHeader>
          <div className="space-y-3 py-2">
            <div><Label>姓名 *</Label><Input className="mt-1 h-11" value={lForm.name} onChange={e => setLForm(p => ({ ...p, name: e.target.value }))} /></div>
            <div><Label>联系电话 *</Label><Input className="mt-1 h-11" inputMode="tel" value={lForm.phone} onChange={e => setLForm(p => ({ ...p, phone: e.target.value }))} /></div>
            <div><Label>职位 *</Label><Input className="mt-1 h-11" placeholder="如：领队、副领队" value={lForm.position} onChange={e => setLForm(p => ({ ...p, position: e.target.value }))} /></div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setLDialog(false)}>取消</Button>
            <Button onClick={saveLeader} className="bg-primary hover:bg-primary text-primary-foreground">保存</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Coach Dialog */}
      <Dialog open={cDialog} onOpenChange={setCDialog}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-sm">
          <DialogHeader><DialogTitle>{cEdit ? '编辑教练员' : '添加教练员'}</DialogTitle></DialogHeader>
          <div className="space-y-3 py-2">
            <div><Label>姓名 *</Label><Input className="mt-1 h-11" value={cForm.name} onChange={e => setCForm(p => ({ ...p, name: e.target.value }))} /></div>
            <div><Label>联系电话 *</Label><Input className="mt-1 h-11" inputMode="tel" value={cForm.phone} onChange={e => setCForm(p => ({ ...p, phone: e.target.value }))} /></div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setCDialog(false)}>取消</Button>
            <Button onClick={saveCoach} className="bg-emerald-600 hover:bg-emerald-700 text-white">保存</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Athlete Dialog */}
      <Dialog open={aDialog} onOpenChange={setADialog}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-sm">
          <DialogHeader><DialogTitle>{aEdit ? '编辑运动员' : '添加运动员'}</DialogTitle></DialogHeader>
          <div className="space-y-3 py-2">
            {/* 照片上传 */}
            <div className="flex flex-col items-center gap-2">
              <div className="relative group">
                {avatarPreview ? (
                  <img src={avatarPreview} alt="运动员照片" className="w-24 h-24 rounded-full object-cover border-2 border-border shadow-sm" />
                ) : (
                  <div className="w-24 h-24 rounded-full bg-muted border-2 border-dashed border-border flex items-center justify-center">
                    <ImageIcon className="w-8 h-8 text-muted-foreground" />
                  </div>
                )}
                <label className="absolute bottom-0 right-0 w-7 h-7 bg-primary rounded-full flex items-center justify-center cursor-pointer shadow hover:bg-primary transition-colors">
                  <Camera className="w-3.5 h-3.5 text-white" />
                  <input type="file" accept="image/jpeg,image/png" className="hidden" onChange={handleAvatarChange} />
                </label>
                {avatarPreview && (
                  <button onClick={clearAvatar} className="absolute -top-1 -right-1 w-5 h-5 bg-red-500 rounded-full flex items-center justify-center text-white shadow hover:bg-red-600 transition-colors">
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              <p className="text-xs text-muted-foreground">免冠照片 <span className="text-red-500">*</span>（JPG/PNG）</p>
            </div>

            {/* 身份证照片上传（必填，敏感信息） */}
            <div className="rounded-lg border border-warningbg bg-warningbg p-3">
              <div className="flex items-center gap-3">
                <div className="relative shrink-0">
                  {idCardPreview ? (
                    <img src={idCardPreview} alt="身份证照片" className="w-16 h-12 rounded object-cover border border-warningbg bg-card" />
                  ) : (
                    <div className="w-16 h-12 rounded border-2 border-dashed border-warningbg bg-card flex items-center justify-center">
                      <ImageIcon className="w-5 h-5 text-amber-300" />
                    </div>
                  )}
                  {idCardPreview && (
                    <button onClick={clearIdCardPhoto} className="absolute -top-1.5 -right-1.5 w-4 h-4 bg-red-500 rounded-full flex items-center justify-center text-white shadow">
                      <X className="w-2.5 h-2.5" />
                    </button>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <Label className="text-warningfg">身份证照片 <span className="text-red-500">*</span></Label>
                  <p className="text-[11px] text-warningfg/90 mt-0.5">上传身份证人像面，需清晰可辨（JPG/PNG）</p>
                  <label className="inline-flex items-center gap-1 mt-1.5 text-xs font-medium text-primary hover:text-primary cursor-pointer">
                    <Camera className="w-3.5 h-3.5" />
                    {idCardPreview ? '重新上传' : '点击上传'}
                    <input type="file" accept="image/jpeg,image/png" className="hidden" onChange={handleIdCardPhotoChange} />
                  </label>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div><Label>姓名 *</Label><Input className="mt-1 h-11" value={aForm.name} onChange={e => setAForm(p => ({ ...p, name: e.target.value }))} /></div>
              <div>
                <Label>性别 *</Label>
                <Select value={aForm.gender} onValueChange={v => setAForm(p => ({ ...p, gender: v }))}>
                  <SelectTrigger className="mt-1 h-11"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="male">男</SelectItem>
                    <SelectItem value="female">女</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div><Label>出生日期 *</Label><Input className="mt-1 h-11" type="date" value={aForm.birthDate} onChange={e => setAForm(p => ({ ...p, birthDate: e.target.value }))} /></div>
            <div>
              <Label>身份证号 *</Label>
              <div className="relative">
                <Input
                  className={`mt-1 h-11 ${idCardTouched && idCardError ? 'border-red-400 pr-8 focus-visible:ring-dangerbg' : idCardTouched && !idCardError && aForm.idCard ? 'border-green-400 pr-8 focus-visible:ring-successbg' : ''}`}
                  placeholder="18位身份证号码"
                  value={aForm.idCard}
                  onChange={e => handleIdCardChange(e.target.value)}
                  onBlur={handleIdCardBlur}
                  maxLength={18}
                />
                {idCardTouched && aForm.idCard && (
                  <span className="absolute right-2.5 top-1/2 -translate-y-1/2">
                    {idCardError ? (
                      <AlertCircle className="w-4 h-4 text-red-500" />
                    ) : (
                      <CheckCircle className="w-4 h-4 text-green-500" />
                    )}
                  </span>
                )}
              </div>
              {idCardTouched && idCardError && (
                <p className="text-xs text-red-500 mt-1 flex items-center gap-1">
                  <AlertCircle className="w-3 h-3" />
                  {idCardError}
                </p>
              )}
              {idCardTouched && !idCardError && aForm.idCard && (
                <p className="text-xs text-successfg mt-1 flex items-center gap-1">
                  <CheckCircle className="w-3 h-3" />
                  身份证号格式正确
                </p>
              )}
              <p className="text-xs text-muted-foreground mt-0.5">输入后自动校验，可自动填充出生日期和性别</p>
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setADialog(false)}>取消</Button>
            <Button
              onClick={saveAthlete}
              className="bg-primary hover:bg-primary text-primary-foreground"
              disabled={avatarUploading || idCardPhotoUploading || (idCardTouched && !!idCardError)}
            >
              {avatarUploading || idCardPhotoUploading ? '上传中...' : '保存'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 居中提示：照片超限 / 必填校验 */}
      <CenterAlert
        open={!!alertMsg}
        title="提示"
        message={alertMsg || ''}
        onClose={() => setAlertMsg(null)}
      />

      {/* 删除运动员确认对话框 */}
      <AlertDialog open={!!deleteAthleteId} onOpenChange={() => setDeleteAthleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除运动员？</AlertDialogTitle>
            <AlertDialogDescription>
              删除后该运动员的所有报名记录也将被删除，此操作不可撤回。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDeleteAthlete} className="bg-red-600 hover:bg-red-700">
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 删除教练员确认对话框 */}
      <AlertDialog open={!!deleteCoachId} onOpenChange={() => setDeleteCoachId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除教练员？</AlertDialogTitle>
            <AlertDialogDescription>
              删除后该教练员的所有关联信息将被删除，此操作不可撤回。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDeleteCoach} className="bg-red-600 hover:bg-red-700">
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 删除领队确认对话框 */}
      <AlertDialog open={!!deleteLeaderId} onOpenChange={() => setDeleteLeaderId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除领队？</AlertDialogTitle>
            <AlertDialogDescription>
              删除后该领队的所有关联信息将被删除，此操作不可撤回。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDeleteLeader} className="bg-red-600 hover:bg-red-700">
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

    </div>
  );
}

// ====== 子组件：运动员 Tab ======
interface AthletesTabProps {
  athletes: Athlete[];
  onAdd: () => void;
  onBatch: () => void;
  onInherit: () => void;
  inheriting: boolean;
  onEdit: (a: Athlete) => void;
  onDelete: (id: string) => void;
}

function AthletesTab({ athletes, onAdd, onBatch, onInherit, inheriting, onEdit, onDelete }: AthletesTabProps) {
  return (
    <TabsContent value="athletes" className="p-3 sm:p-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-3 sm:mb-4 gap-2">
        <span className="text-sm text-muted-foreground">共 {athletes.length} 名运动员</span>
        <div className="flex gap-2 flex-wrap">
          <Button size="sm" onClick={onInherit} disabled={inheriting} variant="outline" className="gap-1.5 border-successbg text-successfg hover:bg-successbg">
            <UserCheck className="w-3.5 h-3.5" />{inheriting ? '导入中...' : '从往期导入'}
          </Button>
          <Button size="sm" onClick={onBatch} variant="outline" className="gap-1.5 border-primary/25 text-primary hover:bg-primary/5">
            <Upload className="w-3.5 h-3.5" />批量上传
          </Button>
          <Button size="sm" onClick={onAdd} className="bg-primary hover:bg-primary text-primary-foreground gap-1.5">
            <Plus className="w-3.5 h-3.5" />添加
          </Button>
        </div>
      </div>
      {athletes.length === 0 ? (
        <div className="text-center py-10 text-muted-foreground text-sm border border-dashed border-border rounded-lg">
          暂无运动员，点击右上角添加
        </div>
      ) : (
        <div className="space-y-2">
          {athletes.map(a => (
            <div key={a.id} className="flex items-center gap-3 px-4 py-3 bg-muted rounded-lg">
              {a.avatarUrl ? (
                <img src={a.avatarUrl} alt={a.name} className="w-8 h-8 rounded-full object-cover border-2 border-white shadow-sm" />
              ) : (
                <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold ${a.gender === 'male' ? 'bg-primary text-primary-foreground' : 'bg-pink-500 text-white'}`}>
                  {a.name[0]}
                </div>
              )}
              <div className="flex-1 min-w-0">
                <div className="font-medium text-foreground text-sm">{a.name}</div>
                <div className="text-xs text-muted-foreground">
                  {a.gender === 'male' ? '男' : '女'} · {a.birthDate}
                  {a.idCard && ` · 证件：${a.idCard.slice(0, 6)}****`}
                </div>
              </div>
              <div className="flex gap-1">
                <button onClick={() => onEdit(a)} className="p-1.5 text-muted-foreground hover:text-muted-foreground">
                  <Edit2 className="w-3.5 h-3.5" />
                </button>
                <button onClick={() => onDelete(a.id)} className="p-1.5 text-muted-foreground hover:text-red-500">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </TabsContent>
  );
}

// ====== 子组件：教练员 Tab ======
interface CoachesTabProps {
  coaches: Coach[];
  onAdd: () => void;
  onEdit: (c: Coach) => void;
  onDelete: (id: string) => void;
}

function CoachesTab({ coaches, onAdd, onEdit, onDelete }: CoachesTabProps) {
  return (
    <TabsContent value="coaches" className="p-3 sm:p-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-3 sm:mb-4 gap-2">
        <span className="text-sm text-muted-foreground">共 {coaches.length} 名教练员</span>
        <Button size="sm" onClick={onAdd} className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5">
          <Plus className="w-3.5 h-3.5" />添加
        </Button>
      </div>
      {coaches.length === 0 ? (
        <div className="text-center py-10 text-muted-foreground text-sm border border-dashed border-border rounded-lg">
          暂无教练员，点击右上角添加
        </div>
      ) : (
        <div className="space-y-2">
          {coaches.map(c => (
            <div key={c.id} className="flex items-center gap-3 px-4 py-3 bg-muted rounded-lg">
              <div className="w-8 h-8 rounded-full bg-emerald-500 flex items-center justify-center text-white text-xs font-bold">
                {c.name[0]}
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-medium text-foreground text-sm">{c.name}</div>
                <div className="text-xs text-muted-foreground">{c.phone}</div>
              </div>
              <div className="flex gap-1">
                <button onClick={() => onEdit(c)} className="p-1.5 text-muted-foreground hover:text-muted-foreground"><Edit2 className="w-3.5 h-3.5" /></button>
                <button onClick={() => onDelete(c.id)} className="p-1.5 text-muted-foreground hover:text-red-500"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            </div>
          ))}
        </div>
      )}
    </TabsContent>
  );
}

// ====== 子组件：领队 Tab ======
interface LeadersTabProps {
  leaders: TeamLeader[];
  onAdd: () => void;
  onEdit: (l: TeamLeader) => void;
  onDelete: (id: string) => void;
}

function LeadersTab({ leaders, onAdd, onEdit, onDelete }: LeadersTabProps) {
  return (
    <TabsContent value="leaders" className="p-3 sm:p-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-3 sm:mb-4 gap-2">
        <span className="text-sm text-muted-foreground">共 {leaders.length} 名领队</span>
        <Button size="sm" onClick={onAdd} className="bg-violet-600 hover:bg-violet-700 text-white gap-1.5">
          <Plus className="w-3.5 h-3.5" />添加
        </Button>
      </div>
      {leaders.length === 0 ? (
        <div className="text-center py-10 text-muted-foreground text-sm border border-dashed border-border rounded-lg">
          暂无领队信息，点击右上角添加
        </div>
      ) : (
        <div className="space-y-2">
          {leaders.map(l => (
            <div key={l.id} className="flex items-center gap-3 px-4 py-3 bg-muted rounded-lg">
              <div className="w-8 h-8 rounded-full bg-violet-500 flex items-center justify-center text-white text-xs font-bold">{l.name[0]}</div>
              <div className="flex-1"><div className="font-medium text-foreground text-sm">{l.name}</div><div className="text-xs text-muted-foreground">{l.phone} · {l.position || '无职位'}</div></div>
              <div className="flex gap-1">
                <button onClick={() => onEdit(l)} className="p-1.5 text-muted-foreground hover:text-muted-foreground"><Edit2 className="w-3.5 h-3.5" /></button>
                <button onClick={() => onDelete(l.id)} className="p-1.5 text-muted-foreground hover:text-red-500"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            </div>
          ))}
        </div>
      )}
    </TabsContent>
  );
}

