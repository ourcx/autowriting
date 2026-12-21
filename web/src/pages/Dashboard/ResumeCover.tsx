import { useState } from "react"
import "./ResumeCover.css"

const photos = [
  { name: "dongshankou", description: "东山口的红砖洋房", author: "Amber Zou", license: "4.0", source: "A_Dongshan_historic_mansion.jpg" },
  { name: "lake", description: "东山湖与远处的广州塔", author: "JULIANISME", license: "4.0", source: "Canton_Tower,_taken_in_Dongshanhu_Park.jpg" },
  { name: "walk", description: "广州东山湖公园水岸", author: "jiang-wen-jie", license: "3.0", source: "广州东湖公园Scenery_in_Guangzhou,_China_-_panoramio_(3).jpg" },
] as const

interface ResumeCoverProps {
  cover: string | null
  title: string
  className?: string
}

export default function ResumeCover({ cover, title, className }: ResumeCoverProps) {
  const [photo] = useState(() => photos[Math.floor(Math.random() * photos.length)])
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const custom = cover && cover !== failedSrc ? cover : null
  return <>
    <img
      className={className}
      src={custom ?? `${import.meta.env.BASE_URL}assets/ui/workbench/${photo.name}.webp`}
      alt={custom ? `${title || "文章"}封面` : photo.description}
      onError={custom ? () => setFailedSrc(custom) : undefined}
    />
    {!custom && <a className="resume-cover-credit" href={`https://commons.wikimedia.org/wiki/File:${encodeURIComponent(photo.source)}`} target="_blank" rel="noreferrer">
      {photo.author} · CC BY-SA {photo.license}
    </a>}
  </>
}
