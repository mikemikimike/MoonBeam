import type React from 'react'
import appIcon from '../../../../resources/icon.png'

interface BrandLogoProps {
  size?: number
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ size = 20 }) => {
  return (
    <img
      src={appIcon}
      width={size}
      height={size}
      alt=""
      draggable={false}
      className="shelf-brand-mark"
    />
  )
}
