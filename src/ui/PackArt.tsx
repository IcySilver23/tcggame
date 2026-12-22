import { useEffect, useState } from 'react'
import type { ProductRow } from '../types'
import { Icon } from './icons'
import { assetUrl } from '../lib/asset-url'

/** Product wrapper art with the same fallback chain as the shop shelf:
 *  product photo → set logo → set symbol → package icon. */
export function PackArt({ p }: { p: ProductRow }) {
  const [imageBroken, setImageBroken] = useState(false)
  const [logoBroken, setLogoBroken] = useState(false)
  const [symbolBroken, setSymbolBroken] = useState(false)
  useEffect(() => {
    setImageBroken(false)
    setLogoBroken(false)
    setSymbolBroken(false)
  }, [p.image_url, p.set_logo, p.set_symbol])
  const imageUrl = assetUrl(p.image_url)
  if (imageUrl && !imageBroken) {
    return (
      <img
        className="pk-art-img"
        src={imageUrl}
        alt=""
        loading="lazy"
        decoding="async"
        onError={() => setImageBroken(true)}
      />
    )
  }
  if (p.set_logo && !logoBroken) {
    return (
      <span className="pk-art-ph" title={p.set_name}>
        <img className="pk-art-logo" src={p.set_logo} alt="" loading="lazy" decoding="async" onError={() => setLogoBroken(true)} />
      </span>
    )
  }
  return (
    <span className="pk-art-ph" title={p.set_name}>
      {p.set_symbol && !symbolBroken
        ? <img className="pk-art-symbol" src={p.set_symbol} alt="" loading="lazy" decoding="async" onError={() => setSymbolBroken(true)} />
        : <Icon name="package" size={28} />}
    </span>
  )
}
