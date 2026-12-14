import ssrLetters from '../img/ssr_letters.png'

// Same currentColor-mask treatment as the lyrics site's navbar mark.
export default function Mark({ className = '' }: { className?: string }) {
  return (
    <span
      className={`mark ${className}`}
      style={{ maskImage: `url(${ssrLetters})`, WebkitMaskImage: `url(${ssrLetters})` }}
      role="img"
      aria-label="Save State Records"
    />
  )
}
