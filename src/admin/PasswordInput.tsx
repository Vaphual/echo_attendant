import { useState, type ComponentProps } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Input } from '@/components/ui/input'

type Props = Omit<ComponentProps<typeof Input>, 'type'> & { visibilityLabel: string }

export default function PasswordInput({ visibilityLabel, disabled, id, ...props }: Props) {
  const [visible, setVisible] = useState(false)
  return <div className="admin-invite-password">
    <Input {...props} id={id} disabled={disabled} type={visible ? 'text' : 'password'} />
    <button type="button" disabled={disabled} aria-label={`${visible ? 'Hide' : 'Show'} ${visibilityLabel}`} aria-pressed={visible} aria-controls={id} onClick={() => setVisible(value => !value)}>
      {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
    </button>
  </div>
}
