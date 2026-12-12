"use client"

import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import Toast from './Toast'

type ToastType = 'success' | 'error' | 'info'

type ShowToast = (message: string, type?: ToastType) => void

const ToastContext = createContext<ShowToast>(() => {})

export function useToast() {
  return useContext(ToastContext)
}

export default function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ message: string; type: ToastType } | null>(null)

  const show = useCallback<ShowToast>((message, type = 'success') => {
    setToast({ message, type })
  }, [])

  return (
    <ToastContext.Provider value={show}>
      {children}
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </ToastContext.Provider>
  )
}
