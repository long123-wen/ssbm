/**
 * 品牌标识「星跃」——统一使用与裁判员系统一致的品牌 LOGO（public/brand/logo-icon.png）。
 * 与 favicon / PWA 图标同源，用于登录页、页头、侧边栏等位置。
 */
import { cn } from '@/lib/utils';

interface Props {
  /** 图标整体尺寸（px） */
  size?: number;
  /** 兼容旧调用方的圆角参数：LOGO 自带圆角，此处仅保留以兼容现有调用 */
  radius?: number;
  className?: string;
  /** 是否使用暗色场景专用 LOGO */
  dark?: boolean;
}

export default function BrandLogo({ size = 56, className, dark = false }: Props) {
  return (
    <img
      src={`/brand/${dark ? 'logo-icon-dark' : 'logo-icon'}.png?v=xingyue-20261227`}
      width={size}
      height={size}
      className={cn('shrink-0 object-contain', className)}
      alt="星跃跳绳赛事报名系统"
      role="img"
      draggable={false}
    />
  );
}
