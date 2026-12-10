import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { XCircle, CheckCircle2 } from 'lucide-react';

/**
 * 屏幕居中的模态提示弹窗（替代角落里的一行字 toast）。
 * 带图标、标题、正文和确认按钮；点遮罩 / 按 Esc / 点按钮均可关闭。
 *
 * variant="success" 用于「操作成功」这类正向反馈（绿色对勾 + 蓝色按钮）；
 * 默认 "error" 用于报错（红色叉 + 深色按钮）。
 */
export function CenterAlert({
  open,
  title = '无法完成操作',
  message,
  onClose,
  variant = 'error',
}: {
  open: boolean;
  title?: string;
  message: string;
  onClose: () => void;
  variant?: 'error' | 'success';
}) {
  const isSuccess = variant === 'success';
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm rounded-2xl [&>button]:hidden">
        <div className="flex flex-col items-center gap-3 pb-1 pt-2">
          <div className={`flex h-14 w-14 items-center justify-center rounded-full ${isSuccess ? 'bg-emerald-100' : 'bg-red-100'}`}>
            {isSuccess
              ? <CheckCircle2 className="h-8 w-8 text-emerald-500" />
              : <XCircle className="h-8 w-8 text-red-500" />}
          </div>
          <DialogHeader className="space-y-1.5">
            <DialogTitle className="text-center text-base text-foreground">{title}</DialogTitle>
            <DialogDescription className="text-center text-sm leading-relaxed text-muted-foreground">
              {message}
            </DialogDescription>
          </DialogHeader>
          <button
            onClick={onClose}
            className={`mt-2 w-full rounded-xl py-2.5 text-sm font-medium text-primary-foreground transition-colors ${
              isSuccess ? 'bg-primary hover:bg-primary/90 active:bg-primary/80' : 'bg-primary hover:bg-primary/90 active:bg-primary/80'
            }`}
          >
            {isSuccess ? '知道了' : '我知道了'}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
