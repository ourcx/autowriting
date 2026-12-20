interface BrandMarkProps {
  size?: number
  className?: string
}

export default function BrandMark({ size = 28, className = "" }: BrandMarkProps) {
  return (
    <img
      src="/brand-icon.png"
      alt=""
      width={size}
      height={size}
      aria-hidden="true"
      className={className}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.24), display: "block", objectFit: "cover" }}
    />
  )
}
