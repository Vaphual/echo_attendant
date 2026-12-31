import { useState, type Ref } from 'react'
import { Command } from 'cmdk'
import { Check, ChevronsUpDown, Search } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from './popover'
export type Option = { value: string; label: string }
type Props = { ref?: Ref<HTMLButtonElement>; id: string; value: string; onChange: (value: string) => void; onBlur: () => void; options: Option[]; placeholder: string; invalid?: boolean; describedBy?: string; allowCustom?: boolean }
export function Combobox({ ref, id, value, onChange, onBlur, options, placeholder, invalid, describedBy, allowCustom }: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const select = (next: string) => { onChange(next); setOpen(false); setQuery(''); onBlur() }
  return <Popover open={open} onOpenChange={next => { setOpen(next); if (!next) onBlur() }}>
    <PopoverTrigger asChild><button ref={ref} id={id} type="button" role="combobox" aria-required="true" aria-expanded={open} aria-invalid={invalid} aria-describedby={describedBy} className={`form-input combobox-trigger ${!value ? 'placeholder' : ''}`}>
      <span>{options.find(option => option.value === value)?.label || value || placeholder}</span><ChevronsUpDown size={15} />
    </button></PopoverTrigger>
    <PopoverContent className="combobox-content"><Command><div className="search-input"><Search size={16} /><Command.Input value={query} onValueChange={setQuery} placeholder="Type to search…" aria-label={`Search ${id}`} /></div><Command.List className="command-list"><Command.Empty>{allowCustom && query.trim() ? <button type="button" className="custom-option" onClick={() => select(query.trim())}>Use “{query.trim()}”</button> : 'No results found.'}</Command.Empty>{options.map(option => <Command.Item key={option.value} value={option.label} onSelect={() => select(option.value)} className="command-item">{option.label}<Check size={15} className={value === option.value ? '' : 'invisible'} /></Command.Item>)}</Command.List></Command></PopoverContent>
  </Popover>
}
