/**
 * 品牌标识「跳绳环」——与 favicon (public/favicon.svg) 完全同源的矢量图形。
 * 橙色渐变圆角底 + 白色绳环 + 交叉双线，用于登录页 / 俱乐部端页头等位置。
 */
import { cn } from '@/lib/utils';

interface Props {
  /** 图标整体尺寸（px） */
  size?: number;
  /** 图标容器圆角，0 表示正方形（用于 favicon 风格） */
  radius?: number;
  className?: string;
}

export default function BrandLogo({ size = 56, radius = 16, className }: Props) {
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      className={cn('shrink-0', className)}
      role="img"
      aria-label="跳绳赛事报名系统"
    >
      <defs>
        <linearGradient id="rj-brand-logo" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#f97316" />
          <stop offset="100%" stopColor="#ea580c" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx={radius} fill="url(#rj-brand-logo)" />
      <circle cx="32" cy="20" r="7" stroke="#ffffff" strokeWidth="5" fill="none" />
      <g stroke="#ffffff" strokeWidth="6" strokeLinecap="round">
        <path d="M20 50 L44 34" />
        <path d="M44 50 L20 34" />
      </g>
    </svg>
  );
}
