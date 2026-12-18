import Sidebar from '../components/Sidebar'
import BrandingProvider from '../components/BrandingProvider'
import ToastProvider from '../components/ToastProvider'

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <BrandingProvider>
      <ToastProvider>
        <div className="min-h-screen">
          <Sidebar />
          <main className="w-full min-w-0 pt-14 pb-24">
            <div className="w-full min-w-0 animate-fade-in-up">{children}</div>
          </main>
        </div>
      </ToastProvider>
    </BrandingProvider>
  )
}
