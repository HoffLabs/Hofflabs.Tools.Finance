'use client'

import { useEffect, useRef, useState } from 'react'

interface Option {
  value: string
  label: string
}

interface MultiSelectDropdownProps {
  allLabel: string
  options: Option[]
  selected: string[]
  onChange: (values: string[]) => void
  storageKey: string
  selectedSuffix?: string
  singularSuffix?: string
}

export default function MultiSelectDropdown({
  allLabel,
  options,
  selected,
  onChange,
  storageKey,
  selectedSuffix = "selected",
  singularSuffix,
}: MultiSelectDropdownProps) {
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) {
          onChange(parsed.filter((value): value is string => typeof value === 'string'))
        }
      }
    } catch {
      // Ignore unavailable or malformed storage.
    }
    setLoaded(true)
  }, [storageKey, onChange])

  useEffect(() => {
    if (!loaded || options.length === 0) return
    const valid = selected.filter(value => options.some(option => option.value === value))
    if (valid.length !== selected.length) {
      onChange(valid)
      return
    }
    try {
      localStorage.setItem(storageKey, JSON.stringify(selected))
    } catch {
      // Ignore unavailable storage.
    }
  }, [loaded, options, selected, onChange, storageKey])

  useEffect(() => {
    if (!open) return

    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }

    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const toggleValue = (value: string) => {
    const next = selected.length === 0
      ? options.filter(option => option.value !== value).map(option => option.value)
      : selected.includes(value)
        ? selected.filter(item => item !== value)
        : [...selected, value]
    onChange(next.length === options.length ? [] : next)
  }

  const singleLabel = selected.length === 1 ? options.find(option => option.value === selected[0])?.label : undefined
  const buttonLabel = selected.length === 0
    ? allLabel
    : singleLabel || `${selected.length} ${selected.length === 1 ? (singularSuffix || selectedSuffix) : selectedSuffix}`

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen(current => !current)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex items-center gap-1.5 rounded-lg border border-border/10 bg-input/10 px-3 py-2 text-sm text-foreground transition hover:border-border/20 focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
      >
        <span className="max-w-[10rem] truncate">{buttonLabel}</span>
        <svg className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {open && (
        <div className="absolute left-0 top-full z-50 mt-1.5 w-64 rounded-xl border border-border/15 bg-popover/95 p-2 shadow-xl backdrop-blur">
          <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-foreground hover:bg-foreground/5">
            <input
              type="checkbox"
              checked={selected.length === 0}
              onChange={() => onChange([])}
              className="h-3.5 w-3.5 rounded border-border/20 bg-input/10 text-emerald-500 focus:ring-emerald-500/50"
            />
            <span>{allLabel}</span>
          </label>

          <div className="my-1 border-t border-border/10" />

          <div className="max-h-64 overflow-y-auto">
            {options.map(option => (
              <label
                key={option.value}
                className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-foreground hover:bg-foreground/5"
              >
                <input
                  type="checkbox"
                  checked={selected.length === 0 || selected.includes(option.value)}
                  onChange={() => toggleValue(option.value)}
                  className="h-3.5 w-3.5 rounded border-border/20 bg-input/10 text-emerald-500 focus:ring-emerald-500/50"
                />
                <span className="truncate">{option.label}</span>
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
