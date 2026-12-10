import { useState } from 'react';
import { Eye, EyeOff, KeyRound, Loader2 } from 'lucide-react';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { clubStore } from '@/lib/store';
import type { ClubAccount } from '@/types';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged?: (club: ClubAccount) => void;
}

/** 密码强度提示：至少 6 位，建议字母+数字组合 */
function passwordHint(password: string): string | null {
  if (!password) return null;
  if (password.length < 6) return '新密码至少需要 6 位字符';
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z0-9]/].filter(re => re.test(password)).length;
  if (kinds < 2) return '建议使用字母与数字组合，安全性更高';
  return null;
}

export default function ClubChangePasswordDialog({ open, onOpenChange, onChanged }: Props) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const reset = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setShowCurrent(false);
    setShowNew(false);
    setShowConfirm(false);
    setError('');
  };

  const handleClose = (next: boolean) => {
    if (submitting) return;
    if (!next) reset();
    onOpenChange(next);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    if (!currentPassword) { setError('请输入当前密码'); return; }
    if (!newPassword) { setError('请输入新密码'); return; }
    if (newPassword.length < 6) { setError('新密码至少需要 6 位字符'); return; }
    if (newPassword !== confirmPassword) { setError('两次输入的新密码不一致'); return; }
    if (newPassword === currentPassword) { setError('新密码不能与当前密码相同'); return; }
    setSubmitting(true);
    try {
      const club = await clubStore.changePassword(currentPassword, newPassword, confirmPassword);
      reset();
      onOpenChange(false);
      if (onChanged) onChanged(club as ClubAccount);
    } catch (err: any) {
      setError(err?.message || '密码修改失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  const newHint = passwordHint(newPassword);

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-primary" />修改登录密码
          </DialogTitle>
          <DialogDescription>需要先输入当前密码，验证通过后才能设置新密码。</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="rounded-lg border border-dangerbg bg-dangerbg px-3 py-2 text-sm text-dangerfg">{error}</div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="cp-current" className="text-sm">当前密码</Label>
            <div className="relative">
              <Input
                id="cp-current"
                type={showCurrent ? 'text' : 'password'}
                value={currentPassword}
                onChange={e => setCurrentPassword(e.target.value)}
                placeholder="请输入当前登录密码"
                className="pr-10"
                autoComplete="current-password"
                disabled={submitting}
                required
              />
              <button
                type="button"
                onClick={() => setShowCurrent(v => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-muted-foreground transition-colors"
                aria-label={showCurrent ? '隐藏密码' : '显示密码'}
                tabIndex={-1}
              >
                {showCurrent ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cp-new" className="text-sm">新密码</Label>
            <div className="relative">
              <Input
                id="cp-new"
                type={showNew ? 'text' : 'password'}
                value={newPassword}
                onChange={e => setNewPassword(e.target.value)}
                placeholder="至少 6 位，建议字母+数字组合"
                className="pr-10"
                autoComplete="new-password"
                disabled={submitting}
                required
              />
              <button
                type="button"
                onClick={() => setShowNew(v => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-muted-foreground transition-colors"
                aria-label={showNew ? '隐藏密码' : '显示密码'}
                tabIndex={-1}
              >
                {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            {newHint && <p className="text-xs text-warningfg">{newHint}</p>}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cp-confirm" className="text-sm">确认新密码</Label>
            <div className="relative">
              <Input
                id="cp-confirm"
                type={showConfirm ? 'text' : 'password'}
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                placeholder="再次输入新密码"
                className="pr-10"
                autoComplete="new-password"
                disabled={submitting}
                required
              />
              <button
                type="button"
                onClick={() => setShowConfirm(v => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-muted-foreground transition-colors"
                aria-label={showConfirm ? '隐藏密码' : '显示密码'}
                tabIndex={-1}
              >
                {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => handleClose(false)} disabled={submitting}>取消</Button>
            <Button type="submit" disabled={submitting} className="gap-1.5">
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              {submitting ? '提交中...' : '确认修改'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
