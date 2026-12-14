import { demoName } from '../lib/title'

/** An album or track name; a demo name ("_Name") renders in italics without the underscore. */
export function Name({ raw, className }: { raw: string; className?: string }) {
  const { name, demo } = demoName(raw)
  return <span className={[className, demo && 'demo'].filter(Boolean).join(' ') || undefined}>{name}</span>
}
