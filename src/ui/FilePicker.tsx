import { FileUp } from 'lucide-react'
import { useRef } from 'react'
import { Button } from './components.tsx'

/** ファイル選択。同じファイルを選び直しても反応する */
export function FilePicker({ accept, label, disabled, onPick }: { accept: string; label: string; disabled?: boolean; onPick: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={input}
        type="file"
        className="visually-hidden"
        tabIndex={-1}
        aria-label={label}
        accept={accept}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) onPick(file)
        }}
      />
      <Button block disabled={disabled} onClick={() => input.current?.click()}>
        <FileUp size={20} aria-hidden />
        {label}
      </Button>
    </>
  )
}
